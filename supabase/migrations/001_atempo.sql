-- Atempo · piloto con Supabase Auth, sin usuarios de ejemplo ni cobros reales.
-- Ejecutar una vez, como propietario del proyecto, en una base nueva.
begin;
create schema atempo_private;
revoke all on schema atempo_private from public, anon, authenticated;
set local search_path = atempo_private, pg_catalog;

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('client','provider','admin')),
  name text not null check (length(name) between 2 and 80),
  phone text not null check (phone ~ '^[+]56[2-9][0-9]{8}$'),
  birth date not null,
  verified boolean not null default false,
  "createdAt" timestamptz not null default now()
);

create table settings (
  id int primary key check (id = 1),
  fee int not null check (fee between 0 and 100)
);
create table services (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(name) between 2 and 80),
  price int not null check (price between 1 and 9999999),
  active boolean not null
);
create table areas (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(name) between 2 and 80),
  active boolean not null
);
create unique index service_name on services(lower(name));
create unique index area_name on areas(lower(name));
insert into settings values (1,12);
insert into services values ('s1','Asistencia personal',24990,true),
  ('s2','Acompañamiento',19990,true),('s3','Gestión de trámites',29990,true);
insert into areas values ('area1','Providencia',true),('area2','Ñuñoa',true),('area3','San Miguel',true);

create sequence booking_code start 1001;
create table bookings (
  id text primary key default 'AT-' || nextval('atempo_private.booking_code')::text,
  "clientId" uuid not null references profiles,
  "providerId" uuid references profiles,
  "serviceId" text not null references services,
  "areaId" text not null references areas,
  "date" date not null,
  "time" text not null check ("time" ~ '^(0[89]|1[0-9]):00$'),
  price int not null check (price > 0),
  commission int not null check (commission between 0 and price),
  card text not null check (card in ('credit','debit')),
  status text not null default 'pending' check (status in ('pending','accepted','completed','cancelled')),
  "createdAt" timestamptz not null default now(),
  "completedAt" timestamptz,
  "cancelledBy" uuid references profiles,
  paid boolean not null default false,
  rating int check (rating between 1 and 5),
  comment text not null default '' check (length(comment) <= 500),
  review_id uuid not null default gen_random_uuid(),
  check ("clientId" <> "providerId"),
  check ((status='completed') = ("completedAt" is not null)),
  check ((status='cancelled') = ("cancelledBy" is not null)),
  check (status='completed' or (not paid and rating is null)),
  check (status not in ('accepted','completed') or "providerId" is not null)
);
-- El índice resuelve también los intentos simultáneos desde distintas sesiones.
create unique index client_slot on bookings("clientId","date","time") where status <> 'cancelled';
create unique index provider_slot on bookings("providerId","date","time") where status <> 'cancelled' and "providerId" is not null;
create index client_history on bookings("clientId","createdAt" desc);
create index provider_history on bookings("providerId","createdAt" desc);
create index pending_queue on bookings("date","time") where status='pending';

create table notices (
  id uuid primary key default gen_random_uuid(),
  "userId" uuid not null references profiles on delete cascade,
  "bookingId" text not null references bookings,
  subject text not null,
  body text not null,
  "createdAt" timestamptz not null default now(),
  "read" boolean not null default false
);
create index inbox on notices("userId","createdAt" desc);

-- Sin políticas para clientes directos. Únicamente las funciones privadas
-- del propietario pueden consultar y escribir las tablas.
alter table profiles enable row level security;
alter table settings enable row level security;
alter table services enable row level security;
alter table areas enable row level security;
alter table bookings enable row level security;
alter table notices enable row level security;
revoke all on all tables in schema atempo_private from public, anon, authenticated;
revoke all on all sequences in schema atempo_private from public, anon, authenticated;

create function atempo_private.snapshot() returns jsonb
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
    select b.* from bookings b
    where me.role='admin' or me.id in (b."clientId",b."providerId")
       or (me.role='provider' and me.verified and b.status='pending'
           and b."date" + b."time"::time > local_now)
  ), contacts as (
    select case when v."clientId"=me.id then v."providerId" else v."clientId" end as person,
           bool_or(v.status='accepted') as contactable
    from visible v where me.id in (v."clientId",v."providerId")
    group by 1
  ), people as (
    select case when p.id=me.id or me.role='admin' then
        to_jsonb(p) || jsonb_build_object('email',coalesce(u.email,''))
      else jsonb_build_object('id',p.id,'role',p.role,'name',p.name,'verified',p.verified,
        'phone',case when c.contactable then p.phone else '' end,'email','','birth','','createdAt','')
      end as person
    from profiles p left join contacts c on c.person=p.id
      left join auth.users u on u.id=p.id and (p.id=me.id or me.role='admin')
    where p.id=me.id or me.role='admin' or c.person is not null
  )
  select jsonb_build_object(
    'actorId',me.id,'today',local_now::date,'now',to_char(local_now,'HH24:MI'),
    'fee',(select fee from settings),
    'users',coalesce((select jsonb_agg(person order by person->>'name') from people),'[]'),
    'services',(select jsonb_agg(s order by s.id) from services s),
    'areas',(select jsonb_agg(a order by a.id) from areas a),
    'bookings',coalesce((select jsonb_agg((to_jsonb(v)-'review_id') ||
      case when me.role='provider' and v.status='pending' then jsonb_build_object('clientId','')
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

create function atempo_private.mutate(payload jsonb) returns jsonb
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
begin
  if uid is null then raise exception 'Inicia sesión para continuar.'; end if;
  if task is null or jsonb_typeof(payload)<>'object' or octet_length(payload::text)>16384 then
    raise exception 'Solicitud no válida.';
  end if;
  -- La identidad y los permisos provienen de Supabase Auth y del perfil privado.
  select * into me from profiles where id=uid for share;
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
      update bookings set status='accepted',"providerId"=uid where id=b.id and status='pending';
      if not found then raise exception 'Otro prestador ya aceptó esta solicitud.'; end if;
      insert into notices("userId","bookingId",subject,body)
        values(b."clientId",b.id,'Reserva confirmada · '||b.id,me.name||' aceptó tu solicitud de '||summary||'.');

    elsif task='cancel' then
      if b.status not in ('pending','accepted') then raise exception 'Esta reserva ya no se puede cancelar.'; end if;
      update bookings set status='cancelled',"cancelledBy"=uid where id=b.id;
      insert into notices("userId","bookingId",subject,body) values(b."clientId",b.id,
        'Reserva cancelada · '||b.id,me.name||' canceló la reserva de '||summary||'. Se simuló el reembolso completo.');
      if b."providerId" is not null and uid=b."clientId" then
        insert into notices("userId","bookingId",subject,body) values(b."providerId",b.id,
          'Reserva cancelada · '||b.id,me.name||' canceló la reserva de '||summary||'.');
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
  elsif task='verify' then
    update profiles set verified=true where id=(payload->>'userId')::uuid and role='provider'
      and not verified and birth <= (local_now::date-interval '18 years')::date;
    if not found then raise exception 'Selecciona un prestador pendiente mayor de edad.'; end if;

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

-- La API pública no expone ninguna función SECURITY DEFINER.
create function public.atempo_state() returns jsonb language sql stable security invoker
set search_path = '' as $$ select atempo_private.snapshot() $$;
create function public.atempo_act(payload jsonb) returns jsonb language sql volatile security invoker
set search_path = '' as $$ select atempo_private.mutate($1) $$;
revoke all on function atempo_private.snapshot(), atempo_private.mutate(jsonb),
  public.atempo_state(), public.atempo_act(jsonb) from public, anon, authenticated;
grant usage on schema atempo_private to authenticated;
grant execute on function atempo_private.snapshot(), atempo_private.mutate(jsonb),
  public.atempo_state(), public.atempo_act(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

-- Primer administrador: el propietario de la base comprueba la identidad y el
-- UUID en Auth y promueve una cuenta de cliente nueva, sin reservas, por SQL.
-- update atempo_private.profiles set role='admin', verified=true
-- where id='<UUID verificado>'::uuid and role='client';
