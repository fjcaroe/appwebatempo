-- Sengo QA · después de 010. Oferta privada sobre una publicación abierta.
-- El monto se pacta al ofertar. Solo la confirmación de pago de prueba
-- convierte la oferta en una reserva, con la comisión vigente en ese instante.
begin;
set local lock_timeout='5s';

alter table atempo_private.settings add column board_base integer not null default 10000
  check (board_base between 1 and 9999999);
create table atempo_private.board_posts (
  id text primary key default gen_random_uuid()::text,
  provider_id uuid not null references atempo_private.profiles,
  area_id text not null references atempo_private.areas,
  title text not null check (length(title) between 4 and 60),
  description text not null check (length(description) between 8 and 350),
  active boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);
create unique index board_publication on atempo_private.board_posts(provider_id,area_id,lower(title)) where active;
create index board_replacements on atempo_private.board_posts(area_id,lower(title)) where active;
create table atempo_private.board_offers (
  id text primary key default gen_random_uuid()::text,
  post_id text not null references atempo_private.board_posts,
  client_id uuid not null references atempo_private.profiles,
  work_day date not null,
  start_hour text not null check (start_hour ~ '^(0[89]|1[0-9]):00$'),
  amount integer not null check (amount between 1 and 9999999),
  status text not null default 'pending' check(status in ('pending','accepted','rejected','withdrawn','booked')),
  booking_id text unique references atempo_private.bookings,
  created_at timestamptz not null default clock_timestamp(),
  check((status='booked')=(booking_id is not null))
);
create index board_by_client on atempo_private.board_offers(client_id,post_id);
create index board_by_post on atempo_private.board_offers(post_id,status);
alter table atempo_private.board_posts enable row level security;
alter table atempo_private.board_offers enable row level security;
revoke all on atempo_private.board_posts,atempo_private.board_offers from public,anon,authenticated,service_role;

-- Cada publicación usa los días, comuna y horario del titular de su ficha.
-- Las ofertas no bloquean capacidad. Se reevalúa al ofertar, aceptar y pagar.
create function atempo_private.board_slots(
  local_now timestamp, post_key text, on_day date default null, at_hour text default null
) returns table(work_day date,hour_text text)
language sql stable security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
  select local_now::date+d,lpad(h::text,2,'0')||':00'
  from board_posts p join profiles u on u.id=p.provider_id join areas a on a.id=p.area_id
  cross join generate_series(coalesce(on_day-local_now::date,0),coalesce(on_day-local_now::date,90)) days(d)
  cross join lateral generate_series(
    greatest(left(u.professional->>'start',2)::int,coalesce(left(at_hour,2)::int,8)),
    least(left(u.professional->>'end',2)::int-1,coalesce(left(at_hour,2)::int,19))
  ) hours(h)
  where p.id=post_key and p.active and a.active and u.role='provider' and u.verified
    and u.birth<=(local_now::date-interval '18 years')::date
    and (u.professional->'areaIds') ? p.area_id
    and d between 0 and 90
    and (u.professional->'days') @> jsonb_build_array(extract(isodow from (local_now::date+d))::int)
    and (local_now::date+d)+make_time(h,0,0)>local_now
    and not exists(select 1 from bookings b where b."providerId"=p.provider_id
      and b."date"=local_now::date+d and b."time"=lpad(h::text,2,'0')||':00' and b.status<>'cancelled')
$$;
revoke all on function atempo_private.board_slots(timestamp,text,date,text) from public,anon,authenticated,service_role;

-- Solo se exponen la publicación y el nombre. Las ofertas no incluyen la
-- identidad de quien oferta. La reserva confirmada utiliza los contactos de 005.
create function atempo_private.board_state(me atempo_private.profiles,local_now timestamp)
returns jsonb language sql stable security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
  with own_offers as materialized (
    select o.* from board_offers o join board_posts p on p.id=o.post_id
    where me.role='admin' or o.client_id=me.id or p.provider_id=me.id
  ), posts as (
    select p.*,case when u.name ~* '[@<>]|https?:|www[.]|[a-z0-9][.][a-z]{2,}|[0-9]([ .()+-]{0,3}[0-9]){6}'
      then 'Prestador' else u.name end as provider_name
    from board_posts p join profiles u on u.id=p.provider_id join areas a on a.id=p.area_id
    where me.role='admin' or p.provider_id=me.id or exists(select 1 from own_offers o where o.post_id=p.id)
      or (me.role='client' and p.active and u.verified and a.active and (u.professional->'areaIds') ? p.area_id)
  )
  select jsonb_build_object(
    'basePrice',(select board_base from settings),
    'posts',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'title',p.title,'description',p.description,'areaId',p.area_id,'providerName',p.provider_name,
      'active',p.active,'createdAt',p.created_at,'slots',case when me.role='client' and p.active then
        coalesce((select jsonb_agg(to_char(s.work_day,'YYYY-MM-DD')||'T'||s.hour_text order by s.work_day,s.hour_text)
          from (
            -- Incluir la hora de la propia oferta, aunque vuelva a haber horas libres anteriores.
            select x.work_day,x.hour_text from board_slots(local_now,p.id) x
            where not exists(select 1 from bookings b where b."clientId"=me.id and b."date"=x.work_day
              and b."time"=x.hour_text and b.status<>'cancelled')
            order by exists(select 1 from own_offers f where f.post_id=p.id and f.work_day=x.work_day
              and f.start_hour=x.hour_text and f.status in ('pending','accepted')) desc,x.work_day,x.hour_text
            limit 60
          ) s),'[]'::jsonb) else '[]'::jsonb end)
      order by p.created_at desc) from posts p),'[]'::jsonb),
    'offers',coalesce((select jsonb_agg(jsonb_build_object(
      'id',o.id,'postId',o.post_id,'date',o.work_day,'time',o.start_hour,'amount',o.amount,
      'status',o.status,'createdAt',o.created_at,'bookingId',o.booking_id)
      order by o.created_at desc) from own_offers o),'[]'::jsonb)
  )
$$;
revoke all on function atempo_private.board_state(atempo_private.profiles,timestamp)
  from public,anon,authenticated,service_role;

create function atempo_private.board_change(payload jsonb)
returns jsonb language plpgsql volatile security invoker
set search_path=pg_catalog,atempo_private,pg_temp set timezone='UTC' as $$
declare
  op text:=payload->>'type';
  target text:=payload->>'id';
  me profiles%rowtype;
  p board_posts%rowtype;
  o board_offers%rowtype;
  local_now timestamp:=now() at time zone 'America/Santiago';
  fields text[];
  cents text;
  created text;
  repeated boolean:=false;
  service_key text;
  worker text;
  summary text;
  pct int;
  minimum int;
begin
  fields:=case op
    when 'boardPrice' then array['type','price']
    when 'boardPost' then array['type','title','description','areaId']
    when 'boardOffer' then array['type','postId','date','time','amount']
    when 'boardDecide' then array['type','id','accept']
    when 'boardClose' then array['type','id']
    when 'boardWithdraw' then array['type','id']
    when 'boardBook' then array['type','id','amount','card'] end;
  if fields is null or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>4096
      or not (payload ?& fields) or payload-fields<>'{}'::jsonb then
    raise sqlstate 'PT400' using message='Solicitud del mural inválida.';
  end if;
  select * into me from profiles where id=active_profile() and account_id=auth.uid();
  if not found or (op='boardPrice' and me.role<>'admin')
     or (op in ('boardPost','boardDecide') and (me.role<>'provider' or not me.verified or me.professional is null
       or me.birth>(local_now::date-interval '18 years')::date))
     or (op in ('boardOffer','boardWithdraw','boardBook') and me.role<>'client')
     or (op='boardClose' and me.role not in ('admin','provider')) then
    raise sqlstate 'PT403' using message='Perfil no autorizado.';
  end if;
  if op in ('boardPrice','boardBook','boardOffer') then
    cents:=case when op='boardPrice' then 'price' else 'amount' end;
    if jsonb_typeof(payload->cents) is distinct from 'number' or payload->>cents !~ '^[1-9][0-9]{0,6}$' then
      raise exception 'Usa un monto entero entre $1 y $9.999.999.';
    end if;
  end if;
  if op='boardPrice' then
    update settings set board_base=(payload->>'price')::int;
  elsif op='boardPost' then
    select * into strict me from profiles where id=me.id for no key update;
    p.title:=btrim(regexp_replace(payload->>'title','[[:space:]]+',' ','g'));
    p.description:=btrim(regexp_replace(payload->>'description','[[:space:]]+',' ','g'));
    p.area_id:=payload->>'areaId';
    if jsonb_typeof(payload->'title') is distinct from 'string' or length(p.title) not between 4 and 60
      or jsonb_typeof(payload->'description') is distinct from 'string' or length(p.description) not between 8 and 350
      or p.title !~ '[[:alpha:]]' or p.description !~ '[[:alpha:]]'
      or (p.title||' '||p.description) ~* '[<>@[:cntrl:]]|https?:|www[.]|[a-z0-9][.][a-z]{2,}|[0-9]([ .()+-]{0,3}[0-9]){6}' then
      raise exception 'Revisa el título y la descripción. Evita incluir teléfonos, correos y enlaces.';
    end if;
    perform 1 from areas where id=p.area_id and active for share;
    if not found or not me.verified or ((me.professional->'areaIds') ? p.area_id) is not true then
      raise exception 'Elige una comuna activa de tu ficha verificada.';
    end if;
    if (select count(*) from board_posts where provider_id=me.id and active)>=5 then
      raise exception 'Cierra uno de tus cinco avisos antes de publicar otro.';
    end if;
    if exists(select 1 from services where active and lower(name)=lower(p.title)) then
      raise exception 'El servicio ya está disponible en el catálogo.';
    end if;
    insert into board_posts(provider_id,area_id,title,description)
      values(me.id,p.area_id,p.title,p.description) returning id into created;
  else
    -- Todos los cambios de una publicación bloquean primero el aviso. Una oferta
    -- ya confirmada no vuelve a reservarse, incluso tras el cierre del aviso.
    if op in ('boardClose','boardOffer') then
      select * into p from board_posts where id=case when op='boardOffer' then payload->>'postId' else target end
        and (op='boardOffer' or provider_id=me.id or me.role='admin') for update;
    else
      select post.* into p from board_posts post join board_offers f on f.post_id=post.id
        where f.id=target and case when op='boardDecide' then post.provider_id=me.id else f.client_id=me.id end
        for update of post;
      if found then select * into o from board_offers where id=target for update; end if;
    end if;
    if p.id is null then raise exception 'El aviso o la oferta no está disponible.'; end if;
    if op='boardBook' then
      if coalesce(payload->>'card','') not in ('debit','credit') or o.amount<>(payload->>'amount')::int then
        raise exception 'Revisa la tarjeta y el monto de la oferta.';
      end if;
      if o.status='booked' then
        if not exists(select 1 from bookings b where b.id=o.booking_id and b."clientId"=me.id
          and b.card=payload->>'card' and b.price=o.amount) then
          raise exception 'Esta oferta ya tiene una reserva. Revisa Mis reservas.';
        end if;
        repeated:=true;
        created:=o.booking_id;
      end if;
    end if;
    if repeated then null;
    elsif not p.active then raise exception 'El aviso está cerrado.';
    elsif op='boardClose' then
      update board_posts set active=false where id=p.id;
      update board_offers set status='withdrawn' where post_id=p.id and status in ('pending','accepted');
    elsif op='boardWithdraw' then
      if o.status not in ('pending','accepted') then raise exception 'Esta oferta ya está cerrada.'; end if;
      update board_offers set status='withdrawn' where id=target;
    else
      if op='boardOffer' then
        if coalesce(payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or coalesce(payload->>'time','') !~ '^(0[89]|1[0-9]):00$' then
          raise exception 'Revisa el día y la hora de la oferta.';
        end if;
        o.work_day:=(payload->>'date')::date;
        o.start_hour:=payload->>'time';
        o.amount:=(payload->>'amount')::integer;
        o.client_id:=me.id;
        if (select count(*) from board_offers f where f.client_id=me.id and f.status in ('pending','accepted')
            and f.work_day+f.start_hour::time>local_now)>=10 then
          raise exception 'Ya tienes diez ofertas en curso.';
        end if;
        if exists(select 1 from board_offers f where f.client_id=me.id and f.post_id=p.id
          and f.status in ('pending','accepted') and f.work_day+f.start_hour::time>local_now) then
          raise exception 'Ya tienes una oferta en curso para este aviso.';
        end if;
        select board_base into strict minimum from settings for share;
        if o.amount<minimum then raise exception 'Revisa la tarifa mínima del mural.'; end if;
      elsif op='boardDecide' and (o.status<>'pending' or jsonb_typeof(payload->'accept') is distinct from 'boolean') then
        raise exception 'Esta oferta ya fue respondida o la respuesta no es válida.';
      elsif op='boardBook' and o.status<>'accepted' then
        raise exception 'Solo puedes pagar una oferta aceptada.';
      end if;
      if o.work_day not between local_now::date and local_now::date+90 or o.work_day+o.start_hour::time<=local_now then
        raise exception 'Elige una hora futura dentro de los próximos 90 días.';
      end if;
      if op='boardDecide' and payload->'accept'='false'::jsonb then
        update board_offers set status='rejected' where id=target;
      else
        select name into worker from profiles where id=p.provider_id and role='provider' and verified for no key update;
        select name||' el '||to_char(o.work_day,'DD/MM/YYYY')||' a las '||o.start_hour into summary
          from areas where id=p.area_id and active for share;
        if worker is null or summary is null or not exists(select 1 from board_slots(local_now,p.id,o.work_day,o.start_hour))
          or exists(select 1 from bookings b where b."clientId"=o.client_id and b."date"=o.work_day
            and b."time"=o.start_hour and b.status<>'cancelled') then
          raise exception 'Esta hora ya no está disponible.';
        end if;
        if op='boardOffer' then
          insert into board_offers(post_id,client_id,work_day,start_hour,amount)
            values(p.id,me.id,o.work_day,o.start_hour,o.amount) returning id into created;
        elsif op='boardDecide' then
          update board_offers set status='accepted' where id=target;
        elsif op='boardBook' then
          select fee into strict pct from settings for share;
          service_key:='mural-'||p.id;
          -- La FK histórica se conserva sin habilitar el servicio en el catálogo.
          insert into services(id,name,price,active) values(service_key,service_key,o.amount,false) on conflict(id) do nothing;
          insert into bookings("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status)
            values(me.id,p.provider_id,service_key,p.area_id,o.work_day,o.start_hour,o.amount,
              round(o.amount*pct/100.0)::int,payload->>'card','accepted') returning id into created;
          update board_offers set status='booked',booking_id=created where id=o.id;
          insert into notices("userId","bookingId",subject,body) values
            (me.id,created,'Reserva confirmada · '||created,worker||' aceptó tu oferta de '||p.title||' en '||summary||'.'),
            (p.provider_id,created,'Reserva confirmada · '||created,'Se confirmó tu servicio de '||p.title||' en '||summary||'.');
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('state',snapshot()) ||
    case when created is null then '{}'::jsonb else jsonb_build_object('id',created) end ||
    case when repeated then '{"replayed":true}'::jsonb else '{}'::jsonb end;
exception
  when unique_violation then raise exception 'El aviso ya existe o el horario acaba de ocuparse.';
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'Revisa los datos del mural.';
end;
$$;
revoke all on function atempo_private.board_change(jsonb) from public,anon,authenticated,service_role;

-- Los servicios internos solo pueden aparecer en reservas a las que el actor
-- ya tiene acceso. El catálogo convencional mantiene su precio y validaciones.
-- Se sustituyen marcadores de las versiones previas conservando OID y permisos.
do $integration$
declare
  src text;
  find text;
begin
  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  find:=$m$'services',(select jsonb_agg(s order by s.id) from services s),$m$;
  if strpos(src,find)=0 then raise exception 'Revisa el catálogo en snapshot.'; end if;
  execute replace(src,find,$m$
    'board',board_state(me,local_now),
    'services',(select jsonb_agg(
       case when p.id is null then to_jsonb(s) else to_jsonb(s)||jsonb_build_object('name',p.title) end
       order by s.id)
      from services s left join board_posts p on s.id='mural-'||p.id
      where p.id is null or exists(select 1 from visible v where v."serviceId"=s.id)),$m$);

  -- La capacidad del catálogo no cambia. Un reemplazo del mural exige otra
  -- publicación activa del mismo servicio y comuna. Se excluyen las renuncias.
  src:=pg_get_functiondef('atempo_private.open_slots(timestamp,date,text,text,text,uuid,text)'::regprocedure);
  find:=$m$join areas a on a.active and e.service_areas ? a.id and (for_area is null or a.id=for_area)$m$;
  if strpos(src,find)=0 then raise exception 'Revisa la definición de open_slots.'; end if;
  execute replace(src,find,find||$m$
  union all
  select candidate.provider_id,b."serviceId",b."areaId",x.work_day,x.hour_text
  from bookings b join board_posts original on b."serviceId"='mural-'||original.id
    join board_posts candidate on candidate.active and candidate.area_id=b."areaId"
      and lower(candidate.title)=lower(original.title)
    cross join lateral board_slots(local_now,candidate.id,b."date",b."time") x
  where for_booking is not null and b.id=for_booking and b.status='pending'
    and b."serviceId"=for_service and b."areaId"=for_area and b."date"=on_day and b."time"=at_hour
    and (for_provider is null or candidate.provider_id=for_provider)
    and not exists(select 1 from relinquished r where r.booking_id=b.id and r.provider_id=candidate.provider_id)
  $m$);

  src:=pg_get_functiondef('atempo_private.mutate(jsonb)'::regprocedure);
  find:=$m$select s.name||' en '||a.name$m$;
  if strpos(src,find)=0 then raise exception 'Revisa el texto de avisos en mutate.'; end if;
  src:=replace(src,find,$m$select coalesce((select x.title from board_posts x where s.id='mural-'||x.id),s.name)||' en '||a.name$m$);
  find:=$m$perform 1 from services where id=b."serviceId" and active for share;$m$;
  if strpos(src,find)=0 then raise exception 'Revisa la aceptación en mutate.'; end if;
  src:=replace(src,find,$m$if b."serviceId" like 'mural-%' then
        perform 1 from board_posts candidate join board_posts original
          on lower(original.title)=lower(candidate.title) and original.area_id=candidate.area_id
          where b."serviceId"='mural-'||original.id and candidate.active and candidate.provider_id=uid
          for share of candidate;
      else
        perform 1 from services where id=b."serviceId" and active for share;
      end if;$m$);
  find:=$m$if task='service' then$m$;
  if strpos(src,find)=0 then raise exception 'Revisa la administración de servicios.'; end if;
  execute replace(src,find,find||$m$
      if target like 'mural-%' or lower(nm) ~ '^mural-[0-9a-f-]{36}$' then
        raise exception 'Los avisos del mural se administran por separado.';
      end if;$m$);

  src:=pg_get_functiondef('public.atempo_act(jsonb)'::regprocedure);
  find:=$m$case op$m$;
  if strpos(src,find)=0 or strpos(src,'atempo_private.guard_request(')=0 then
    raise exception 'Se requiere la pasarela con límites de 010.';
  end if;
  src:=replace(src,find,find||$m$
    when 'boardPrice','boardPost','boardClose','boardOffer','boardDecide','boardWithdraw','boardBook' then
      result:=atempo_private.board_change(payload);$m$);
  find:=$m$if op='book' then ref:=result->>'id';$m$;
  if strpos(src,find)=0 then raise exception 'Revisa la auditoría de reservas.'; end if;
  execute replace(src,find,$m$if op='boardBook' and result->'replayed'='true'::jsonb then
    return jsonb_set(result,'{state,contactEmail}',
      coalesce((select to_jsonb(c.email) from notification_contacts c where c.account_id=me.account_id),'null'::jsonb));
  end if;
  if op in ('book','boardBook') then ref:=result->>'id';$m$);

  src:=pg_get_functiondef('public.atempo_track(text,text,uuid,jsonb)'::regprocedure);
  find:=$m$and ((role_in='client' and p in ('reservar','reservas'))$m$;
  if strpos(src,find)=0 then raise exception 'Revisa las pantallas de actividad.'; end if;
  src:=replace(src,find,$m$and (p='mural' or (role_in='client' and p in ('reservar','reservas'))$m$);
  find:=$m$source_in='demo' and k='action' and e in ($m$;
  if strpos(src,find)=0 then raise exception 'Revisa los eventos de demo.'; end if;
  execute replace(src,find,find||$m$'boardPrice','boardPost','boardClose','boardOffer','boardDecide','boardWithdraw','boardBook',$m$);
end;
$integration$;
notify pgrst,'reload schema';
commit;
