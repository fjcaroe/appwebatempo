-- Sengo QA · 005 · Ejecutar después de la revisión documental de 004.
-- Cada solicitud sigue pendiente hasta ser aceptada. Se consulta capacidad
-- al reservar y de nuevo al aceptar, con exclusión por agenda y por renuncia.
begin;
set local lock_timeout = '5s';

insert into atempo_private.areas(id,name,active)
values ('area4','Vitacura',true) on conflict do nothing;

-- Conserva los prestadores que dejaron una solicitud. Nunca se entrega esta
-- lista a clientes, prestadores ni en el JSON completo de los movimientos.
create table atempo_private.relinquished (
  booking_id text not null references atempo_private.bookings(id),
  provider_id uuid not null references atempo_private.profiles(id),
  left_at timestamptz not null default now(),
  primary key (booking_id,provider_id)
);
alter table atempo_private.relinquished enable row level security;
revoke all on atempo_private.relinquished from public,anon,authenticated;

-- Única regla de capacidad para el calendario, la bandeja, los conteos y las
-- mutaciones. Los parámetros acotan la generación de fechas y horas al evaluar
-- una sola reserva. La hora final queda fuera del intervalo.
create function atempo_private.open_slots(
  local_now timestamp,
  on_day date default null, at_hour text default null,
  for_service text default null, for_area text default null,
  for_provider uuid default null, for_booking text default null
) returns table(provider_id uuid, service_id text, area_id text, work_day date, hour_text text)
language sql stable security invoker
set search_path=pg_catalog,atempo_private,pg_temp as $$
  with eligible as materialized (
    select p.id, p.professional->'serviceIds' as services_offered,
      p.professional->'areaIds' as service_areas, p.professional->'days' as work_days,
      left(p.professional->>'start',2)::int as h1, left(p.professional->>'end',2)::int as h2
    from profiles p
    where p.role='provider' and p.verified and p.professional is not null
      and (for_provider is null or p.id=for_provider)
      and (for_service is null or (p.professional->'serviceIds') ? for_service)
      and (for_area is null or (p.professional->'areaIds') ? for_area)
      and (for_booking is null or not exists (
        select 1 from relinquished r where r.booking_id=for_booking and r.provider_id=p.id
      ))
  ), hours_open as materialized (
    select e.id,local_now::date+d as work_day,lpad(h::text,2,'0')||':00' as hour_text
    from eligible e
    cross join generate_series(coalesce(on_day-local_now::date,0),coalesce(on_day-local_now::date,90)) days(d)
    cross join lateral generate_series(
      greatest(e.h1,coalesce(left(at_hour,2)::int,8)),
      least(e.h2-1,coalesce(left(at_hour,2)::int,19))
    ) hours(h)
    where d between 0 and 90
      and e.work_days @> jsonb_build_array(extract(isodow from (local_now::date+d))::int)
      and (local_now::date+d)+make_time(h,0,0)>local_now
      and not exists (
        select 1 from bookings b
        where b."providerId"=e.id and b."date"=local_now::date+d
          and b."time"=(lpad(h::text,2,'0')||':00') and b.status in ('accepted','completed')
      )
  )
  select e.id,s.id,a.id,o.work_day,o.hour_text
  from eligible e join hours_open o on o.id=e.id
    join services s on s.active and e.services_offered ? s.id and (for_service is null or s.id=for_service)
    join areas a on a.active and e.service_areas ? a.id and (for_area is null or a.id=for_area)
$$;
revoke all on function atempo_private.open_slots(timestamp,date,text,text,text,uuid,text)
  from public,anon,authenticated;

create or replace function atempo_private.snapshot() returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, atempo_private, pg_temp
set timezone = 'UTC' as $$
declare
  me profiles%rowtype;
  local_now timestamp := now() at time zone 'America/Santiago';
  result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para continuar.'; end if;
  select * into me from profiles where id=auth.uid();
  if not found then return jsonb_build_object('actorId',null); end if;

  with visible as (
    select b.*, (b.status='pending' and exists(
        select 1 from relinquished r where r.booking_id=b.id
      )) as replacement from bookings b
    where me.role='admin' or me.id in (b."clientId",b."providerId")
       or (me.role='provider' and me.verified and b.status='pending'
           and b."date" + b."time"::time > local_now
           and exists(select 1 from open_slots(local_now,b."date",b."time",
             b."serviceId",b."areaId",me.id,b.id)))
  ), contacts as (
    select case when v."clientId"=me.id then v."providerId" else v."clientId" end as person,
           bool_or(v.status='accepted') as contactable,
           bool_or(v.status in ('accepted','completed')) as has_service
    from visible v where me.id in (v."clientId",v."providerId")
    group by 1
  ), people as (
    select case when p.id=me.id or me.role='admin' then
        jsonb_build_object('id',p.id,'role',p.role,'name',p.name,'verified',p.verified,
          'phone',p.phone,'email',coalesce(u.email,''),'birth',p.birth,'createdAt',p."createdAt")
      else jsonb_build_object('id',p.id,'role',p.role,'name',p.name,'verified',p.verified,
        'phone',case when c.contactable then p.phone else '' end,'email','','birth','','createdAt','')
      end || case when p.role='provider' and p.professional is not null
        and (p.id=me.id or (me.role='client' and c.has_service))
        then jsonb_build_object('professional',p.professional)
        else '{}'::jsonb end as person
    from profiles p left join contacts c on c.person=p.id
      left join auth.users u on u.id=p.id and (p.id=me.id or me.role='admin')
    where p.id=me.id or me.role='admin' or c.person is not null
  )
  select jsonb_build_object(
    'actorId',me.id,'today',local_now::date,'now',to_char(local_now,'HH24:MI'),
    'fee',(select fee from settings),
    'documents',atempo_private.documents_state(),
    -- Solo se publican combinaciones de servicio, comuna y horas. No se
    -- muestran quiénes trabajan, sus bloqueos ni sus horarios individuales.
    'availability',case when me.role='client' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'serviceId',c.service_id, 'areaId',c.area_id, 'slots',c.slots
      ) order by c.service_id,c.area_id)
      from (
        select free.service_id,free.area_id,jsonb_agg(free.slot order by free.slot) as slots
        from (
          select distinct x.service_id,x.area_id,
            to_char(x.work_day,'YYYY-MM-DD')||'T'||x.hour_text as slot
          from open_slots(local_now) x
          where not exists (select 1 from bookings mine where mine."clientId"=me.id
            and mine."date"=x.work_day and mine."time"=x.hour_text and mine.status<>'cancelled')
        ) free group by free.service_id,free.area_id
      ) c
    ),'[]'::jsonb) else '[]'::jsonb end,
    'coverage',case when me.role='admin' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId',p.id,'areaIds',p.professional->'areaIds','serviceIds',p.professional->'serviceIds',
        'days',p.professional->'days','start',p.professional->>'start','end',p.professional->>'end'
      ) order by p.id)
      from profiles p where p.role='provider' and p.professional is not null
    ),'[]'::jsonb) else '[]'::jsonb end,
    'users',coalesce((select jsonb_agg(person order by person->>'name') from people),'[]'),
    'services',(select jsonb_agg(s order by s.id) from services s),
    'areas',(select jsonb_agg(a order by a.id) from areas a),
    'bookings',coalesce((select jsonb_agg((to_jsonb(v)-'review_id') ||
      case when me.role='provider' and v.status='pending' then jsonb_build_object('clientId','')
           when me.role='admin' and v.status='pending' then jsonb_build_object(
             'eligibleCount',(select count(*) from open_slots(local_now,v."date",v."time",
               v."serviceId",v."areaId",null,v.id)))
           else '{}'::jsonb end order by v."createdAt" desc) from visible v),'[]'),
    'notices',coalesce((select jsonb_agg(n order by n."createdAt" desc)
      from notices n where n."userId"=me.id),'[]'),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',r.review_id,
      'providerId',r."providerId",'rating',r.rating,'comment',r.comment,
      'completedAt',r."completedAt") order by r."completedAt" desc)
      from bookings r join contacts c on c.person=r."providerId"
      where me.role='client' and r.rating is not null),'[]')
  ) into result;
  return result;
end;
$$;

create or replace function atempo_private.mutate(payload jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, atempo_private, pg_temp
set timezone = 'UTC' as $$
declare
  uid uuid := auth.uid();
  task text := payload->>'type';
  local_now timestamp := now() at time zone 'America/Santiago';
  me profiles%rowtype;
  b bookings%rowtype;
  target text := payload->>'id';
  created text;
  nm text;
  phone_cl text;
  day_value date;
  hour_value text := payload->>'time';
  amount integer;
  pct integer;
  summary text;
  batch_count int;
  payees int;
  periods int;
  candidate uuid;
begin
  if uid is null then raise exception 'Inicia sesión para continuar.'; end if;
  if task is null or jsonb_typeof(payload)<>'object' or octet_length(payload::text)>16384 then
    raise exception 'Solicitud no válida.';
  end if;
  -- La identidad y los permisos provienen de Supabase Auth y del perfil privado.
  -- Serializa las aceptaciones de una misma persona. La ficha y la
  -- verificación no pueden variar mientras se confirma la asignación.
  if task='accept' then
    select * into me from profiles where id=uid for no key update;
  else
    select * into me from profiles where id=uid for share;
  end if;
  if task<>'register' and not found then raise exception 'Completa tu perfil primero.'; end if;

  if task in ('register','service','area') then
    nm := btrim(regexp_replace(payload->>'name','[[:space:]]+',' ','g'));
    if jsonb_typeof(payload->'name') is distinct from 'string' or length(nm) not between 2 and 80
       or nm ~ '[<>[:cntrl:]]' or nm !~ '[[:alnum:]]' then
      raise exception 'Ingresa un nombre válido de 2 a 80 caracteres.';
    end if;
  end if;

  if task='register' then
    if me.id is not null then raise exception 'Esta cuenta ya tiene perfil.'; end if;
    if not exists (select 1 from auth.users a where a.id=uid and nullif(a.email,'') is not null) then
      raise exception 'Se requiere una cuenta con correo.';
    end if;
    if coalesce(payload->>'role','') not in ('provider','client') or nm !~ '[[:alpha:]]' then
      raise exception 'Revisa tu nombre y tipo de cuenta.';
    end if;
    if coalesce(payload->>'birth','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Revisa tu fecha de nacimiento.';
    end if;
    day_value := (payload->>'birth')::date;
    if day_value < date '1900-01-01' or day_value >= local_now::date then
      raise exception 'Revisa tu fecha de nacimiento.';
    end if;
    if payload->>'role'='provider' and day_value > (local_now::date - interval '18 years')::date then
      raise exception 'Debes tener al menos 18 años para ser prestador.';
    end if;
    phone_cl := regexp_replace(coalesce(payload->>'phone',''),'[[:space:]()-]','','g');
    if phone_cl !~ '^([+]?56)?[2-9][0-9]{8}$' then
      raise exception 'Ingresa un teléfono chileno de 9 dígitos.';
    end if;
    insert into profiles(id,role,name,phone,birth,verified)
      values(uid,payload->>'role',nm,'+56'||right(phone_cl,9),day_value,payload->>'role'='client');
    created := uid::text;

  elsif task='book' and me.role='client' then
    if coalesce(payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Revisa la fecha de la reserva.';
    end if;
    day_value := (payload->>'date')::date;
    if day_value not between local_now::date and local_now::date+90
       or coalesce(hour_value,'') !~ '^(0[89]|1[0-9]):00$' then
      raise exception 'Elige un bloque de 08:00 a 19:00 dentro de los próximos 90 días.';
    end if;
    if day_value + hour_value::time <= local_now then raise exception 'La hora elegida ya pasó.'; end if;
    if coalesce(payload->>'card','') not in ('credit','debit') then
      raise exception 'Elige una tarjeta de prueba.';
    end if;
    select price into amount from services where id=payload->>'serviceId' and active for share;
    if not found then raise exception 'Este servicio ya no está disponible.'; end if;
    if to_jsonb(amount) is distinct from payload->'price' then
      raise exception 'Cambió el precio. Vuelve a revisar el total.';
    end if;
    perform 1 from areas where id=payload->>'areaId' and active for share;
    if not found then raise exception 'Esta comuna ya no está disponible.'; end if;
    -- Una solicitud no retiene la agenda de un prestador sin su aceptación.
    -- Se bloquea un candidato para validar la capacidad antes de insertar.
    select p.id into candidate from profiles p join open_slots(local_now,day_value,
      hour_value,payload->>'serviceId',payload->>'areaId') x on x.provider_id=p.id
      order by p.id limit 1 for share of p;
    if candidate is null or not exists (
      select 1 from open_slots(local_now,day_value,hour_value,
        payload->>'serviceId',payload->>'areaId',candidate)
    ) then raise exception 'Ya no hay prestadores disponibles para ese servicio, comuna y hora.'; end if;
    select fee into strict pct from settings for share;
    insert into bookings("clientId","serviceId","areaId","date","time",price,commission,card)
      values(uid,payload->>'serviceId',payload->>'areaId',day_value,hour_value,amount,
        round(amount*pct/100.0)::int,payload->>'card') returning id into created;

  elsif task in ('accept','cancel','complete','rate') then
    -- Solo el primer prestador en bloquear la solicitud pendiente puede tomarla.
    select * into b from bookings
      where id=target and (uid in ("clientId","providerId") or
        (task='accept' and me.role='provider' and me.verified and status='pending'))
      for update;
    if not found then raise exception 'La reserva ya no está disponible.'; end if;
    select s.name||' en '||a.name||' el '||to_char(b."date",'DD/MM/YYYY')||' a las '||b."time"
      into summary from services s, areas a where s.id=b."serviceId" and a.id=b."areaId";

    if task='accept' then
      if me.role<>'provider' or not me.verified or b.status<>'pending' or uid=b."clientId"
         or b."date"+b."time"::time <= local_now then
        raise exception 'Esta solicitud ya no está disponible.';
      end if;
      perform 1 from services where id=b."serviceId" and active for share;
      if not found then raise exception 'Este servicio ya no está disponible.'; end if;
      perform 1 from areas where id=b."areaId" and active for share;
      if not found or not exists (select 1 from open_slots(local_now,b."date",b."time",
          b."serviceId",b."areaId",uid,b.id)) then
        raise exception 'Esta solicitud ya no está disponible en tu agenda.';
      end if;
      update bookings set status='accepted',"providerId"=uid where id=b.id and status='pending';
      if not found then raise exception 'Otro prestador ya aceptó esta solicitud.'; end if;
      insert into notices("userId","bookingId",subject,body)
        values(b."clientId",b.id,'Reserva confirmada · '||b.id,me.name||' aceptó tu solicitud de '||summary||'.');

    elsif task='cancel' then
      if b.status not in ('pending','accepted') then raise exception 'Esta reserva ya no se puede cancelar.'; end if;
      if me.role='provider' and uid=b."providerId" and b.status='accepted'
        and b."date"+b."time"::time>local_now then
        -- La renuncia libera el bloque y conserva el código, monto y comisión.
        -- Sin multa ni reembolso automático mientras se busca reemplazo.
        insert into relinquished(booking_id,provider_id) values(b.id,uid);
        update bookings set status='pending',"providerId"=null where id=b.id;
        insert into notices("userId","bookingId",subject,body) values
          (b."clientId",b.id,'Buscando reemplazo · '||b.id,
            me.name||' ya no puede asistir. Buscamos otro prestador para '||summary||
            '. Puedes mantener tu solicitud o cancelarla.'),
          (uid,b.id,'Asignación liberada · '||b.id,
            'Liberaste tu horario para '||summary||'. La solicitud volverá a otros prestadores disponibles.');
      else
        update bookings set status='cancelled',"cancelledBy"=uid where id=b.id;
        insert into notices("userId","bookingId",subject,body) values(b."clientId",b.id,
          'Reserva cancelada · '||b.id,me.name||' canceló la reserva de '||summary||'. Se simuló el reembolso completo.');
        if b."providerId" is not null and uid=b."clientId" then
          insert into notices("userId","bookingId",subject,body) values(b."providerId",b.id,
            'Reserva cancelada · '||b.id,me.name||' canceló la reserva de '||summary||'.');
        end if;
      end if;

    elsif task='complete' then
      if b."providerId" is distinct from uid or me.role<>'provider' or not me.verified or b.status<>'accepted' then
        raise exception 'Solo el prestador asignado puede finalizar una reserva confirmada.';
      end if;
      if local_now < b."date"+b."time"::time+interval '1 hour' then
        raise exception 'Podrás completar el servicio al terminar el bloque reservado.';
      end if;
      update bookings set status='completed',"completedAt"=now() where id=b.id;
      insert into notices("userId","bookingId",subject,body) values(b."clientId",b.id,
        'Servicio finalizado · '||b.id,me.name||' finalizó '||summary||'. Puedes calificar la atención desde Mis reservas.');

    else
      if b."clientId"<>uid or b.status<>'completed' or b.rating is not null then
        raise exception 'Esta reserva no admite otra evaluación.';
      end if;
      if jsonb_typeof(payload->'rating') is distinct from 'number' or (payload->>'rating') !~ '^[1-5]$'
         or jsonb_typeof(payload->'comment') is distinct from 'string' or length(payload->>'comment')>500 then
        raise exception 'Selecciona entre 1 y 5 estrellas y escribe hasta 500 caracteres.';
      end if;
      update bookings set rating=(payload->>'rating')::int,comment=btrim(payload->>'comment') where id=b.id;
    end if;

  elsif task='read' then
    update notices set "read"=true where "userId"=uid and not "read";

  elsif me.role<>'admin' then
    raise exception 'Tu cuenta no tiene permiso para esta acción.';
  elsif task='payout' then
    if jsonb_typeof(payload->'ids') is distinct from 'array' then raise exception 'Falta la lista de servicios.'; end if;
    with settled as (
      update bookings set paid=true where status='completed' and not paid
        and id in (select jsonb_array_elements_text(payload->'ids'))
      returning "providerId","completedAt"
    )
    select count(*),count(distinct "providerId"),
      count(distinct date_trunc('week',"completedAt" at time zone 'America/Santiago'))
      into batch_count,payees,periods from settled;
    if batch_count<>jsonb_array_length(payload->'ids') or payees<>1 or periods<>1 then
      raise exception 'Revisa los pagos pendientes de un solo prestador y una misma semana.';
    end if;

  elsif task='fee' then
    if jsonb_typeof(payload->'fee') is distinct from 'number' or (payload->>'fee') !~ '^([0-9]{1,2}|100)$' then
      raise exception 'Usa una comisión entera entre 0 y 100.';
    end if;
    update settings set fee=(payload->>'fee')::int;

  elsif task in ('service','area') then
    if jsonb_typeof(payload->'active') is distinct from 'boolean' then raise exception 'Elige un estado.'; end if;
    if task='service' then
      if jsonb_typeof(payload->'price') is distinct from 'number' or (payload->>'price') !~ '^[1-9][0-9]{0,6}$' then
        raise exception 'Usa un precio entre $1 y $9.999.999.';
      end if;
      if target is null then
        insert into services(name,price,active) values(nm,(payload->>'price')::int,(payload->>'active')::boolean)
          returning id into created;
      else
        update services set name=nm,price=(payload->>'price')::int,active=(payload->>'active')::boolean where id=target;
        if not found then raise exception 'No encontramos el servicio.'; end if;
      end if;
    elsif target is null then
      insert into areas(name,active) values(nm,(payload->>'active')::boolean) returning id into created;
    else
      update areas set name=nm,active=(payload->>'active')::boolean where id=target;
      if not found then raise exception 'No encontramos la comuna.'; end if;
    end if;
  else
    raise exception 'Acción no disponible.';
  end if;

  return jsonb_build_object('state',atempo_private.snapshot()) ||
    case when created is null then '{}'::jsonb else jsonb_build_object('id',created) end;
exception
  when unique_violation then
    if task in ('book','accept') then raise exception 'Ya tienes otro servicio a esa hora.'; end if;
    raise exception 'Ya existe este registro.';
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Revisa los datos ingresados.';
end;
$$;

notify pgrst,'reload schema';
commit;
