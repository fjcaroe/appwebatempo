-- Sengo QA · después de 017. Solo cambia la lectura del mural.
-- La escritura y el reemplazo mantienen la comprobación puntual en board_slots.
begin;
set local lock_timeout='5s';

create or replace function atempo_private.board_state(me atempo_private.profiles,local_now timestamp)
returns jsonb language sql stable security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
  with own_offers as materialized (
    select o.* from board_offers o join board_posts p on p.id=o.post_id
    where me.role='admin' or o.client_id=me.id or p.provider_id=me.id
  ), posts as materialized (
    -- Un aviso histórico puede seguir visible por una oferta sin admitir horas nuevas.
    select p.*,case when u.name ~* '[@<>]|https?:|www[.]|[a-z0-9][.][a-z]{2,}|[0-9]([ .()+-]{0,3}[0-9]){6}'
      then 'Prestador' else u.name end as provider_name,
      me.role='client' and p.active and a.active and u.role='provider' and u.verified
        and u.birth<=(local_now::date-interval '18 years')::date
        and (u.professional->'areaIds') ? p.area_id as eligible
    from board_posts p join profiles u on u.id=p.provider_id join areas a on a.id=p.area_id
    where me.role='admin' or p.provider_id=me.id or exists(select 1 from own_offers o where o.post_id=p.id)
      or (me.role='client' and p.active and u.verified and a.active and (u.professional->'areaIds') ? p.area_id)
  ), providers as materialized (
    select distinct provider_id from posts where eligible
  ), occupied as (
    -- Agrupar las reservas vigentes solo de los prestadores visibles en los 91 días.
    select b."providerId", jsonb_object_agg(to_char(b."date",'YYYY-MM-DD')||'T'||b."time",true) as busy
    from bookings b join providers p on p.provider_id=b."providerId"
    where b.status<>'cancelled' and b."date" between local_now::date and local_now::date+90
    group by b."providerId"
  ), workers as materialized (
    select u.id, u.professional->'days' as days, coalesce(o.busy,'{}'::jsonb) as busy,
      greatest(left(u.professional->>'start',2)::int,8) as first_hour,
      least(left(u.professional->>'end',2)::int-1,19) as last_hour
    from providers p join profiles u on u.id=p.provider_id
    left join occupied o on o."providerId"=p.provider_id
  ), calendar as materialized (
    -- Una sola vez por lectura, en hora civil de Santiago. Comparar el inicio
    -- exacto con ahora y la anticipación con el minuto, como en 011 y 013.
    select local_now::date+d as work_day, jsonb_build_array(extract(isodow from local_now::date+d)::int) as weekday,
           h, lpad(h::text,2,'0')||':00' as hour_text,
           to_char(local_now::date+d,'YYYY-MM-DD')||'T'||lpad(h::text,2,'0')||':00' as slot
    from generate_series(0,90) days(d)
    cross join generate_series((select min(first_hour) from workers),(select max(last_hour) from workers)) hours(h)
    where (local_now::date+d)+make_time(h,0,0)>local_now
      and (local_now::date+d)+make_time(h,0,0)>=date_trunc('minute',local_now)
        +(select make_interval(mins=>lead_minutes) from settings)
      and not exists(select 1 from bookings b where b."clientId"=me.id and b."date"=local_now::date+d
        and b."time"=lpad(h::text,2,'0')||':00' and b.status<>'cancelled')
  ), free as materialized (
    -- Las publicaciones del mismo prestador comparten su agenda.
    select w.id, c.work_day, c.hour_text, c.slot
    from workers w join calendar c on c.h between w.first_hour and w.last_hour and w.days @> c.weekday
    where not (w.busy ? c.slot)
  ), preferred as (
    select distinct post_id,work_day,start_hour from own_offers
    where status in ('pending','accepted')
  ), ranked as (
    -- Conservar la hora de una oferta en curso aunque supere las primeras 60.
    select p.id,f.slot,row_number() over (
      partition by p.id order by (o.post_id is not null) desc,f.work_day,f.hour_text) as pos
    from posts p join free f on f.id=p.provider_id
    left join preferred o on o.post_id=p.id and o.work_day=f.work_day and o.start_hour=f.hour_text
    where p.eligible
  ), by_post as (
    select id,jsonb_agg(slot order by slot collate "C") as slots
    from ranked where pos<=60 group by id
  )
  select jsonb_build_object(
    'basePrice',(select board_base from settings),
    'posts',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'title',p.title,'description',p.description,'areaId',p.area_id,'providerName',p.provider_name,
      'active',p.active,'createdAt',p.created_at,'slots',coalesce(s.slots,'[]'::jsonb))
      order by p.created_at desc) from posts p left join by_post s on s.id=p.id),'[]'::jsonb),
    'offers',coalesce((select jsonb_agg(jsonb_build_object(
      'id',o.id,'postId',o.post_id,'date',o.work_day,'time',o.start_hour,'amount',o.amount,
      'status',o.status,'createdAt',o.created_at,'bookingId',o.booking_id)
      order by o.created_at desc) from own_offers o),'[]'::jsonb)
  )
$$;
revoke all on function atempo_private.board_state(atempo_private.profiles,timestamp)
  from public,anon,authenticated,service_role;
commit;
