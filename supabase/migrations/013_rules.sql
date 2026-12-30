-- Sengo QA · después de 012. Anticipación y cancelaciones, en minutos
-- de hora civil de Santiago. Valores iniciales para simular el piloto.
begin;
set local lock_timeout='5s';

alter table atempo_private.settings
  add column lead_minutes int not null default 60 check (lead_minutes between 0 and 10080),
  add column client_notice int not null default 120 check (client_notice between 0 and 10080),
  add column provider_notice int not null default 240 check (provider_notice between 0 and 10080);

-- NULL identifica las reservas previas. No se les imponen plazos retroactivos.
alter table atempo_private.bookings
  add column "clientUntil" text,
  add column "providerUntil" text,
  add constraint booking_deadlines_pair check (("clientUntil" is null)=("providerUntil" is null));

create function atempo_private.enforce_booking_rules() returns trigger
language plpgsql security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  stamp timestamp:=date_trunc('minute',now() at time zone 'America/Santiago');
  start_at timestamp;
  cutoff timestamp;
  remaining int;
  cfg settings%rowtype;
begin
  if tg_table_name='board_offers' then
    -- Siempre se puede rechazar o retirar. Al pagar se inserta la reserva
    -- y se vuelve a comprobar la anticipación con las reglas vigentes.
    if tg_op='UPDATE' and new.status<>'accepted' then return new; end if;
    start_at:=new.work_day+new.start_hour::time;
  elsif tg_op='UPDATE' then
    if old."clientUntil" is null then return new; end if;
    if new.status='cancelled' and new."cancelledBy"=old."clientId" then
      -- Una solicitud pendiente, también al buscar reemplazo, puede
      -- cancelarse hasta el inicio aunque haya pasado el plazo original.
      cutoff:=case when old.status='pending' then old."date"+old."time"::time
                   else old."clientUntil"::timestamp end;
    elsif old.status='accepted' and new.status in ('pending','cancelled') then
      cutoff:=old."providerUntil"::timestamp;
    end if;
    if stamp>=cutoff then
      raise exception 'El plazo de cancelación de esta reserva ya venció.';
    end if;
    -- La aceptación de una solicitud ya reservada y el reemplazo conservan
    -- las condiciones originales, incluso tras un cambio en administración.
    return new;
  else
    start_at:=new."date"+new."time"::time;
  end if;

  select * into strict cfg from settings where id=1 for share;
  remaining:=(extract(epoch from (start_at-stamp))/60)::int;
  if remaining<=0 or remaining<cfg.lead_minutes then
    raise exception 'Elige un horario futuro con al menos % minutos de anticipación.',cfg.lead_minutes;
  end if;
  if tg_table_name='bookings' then
    -- División entera para que incluso una reserva cercana disponga de
    -- al menos la mitad del tiempo inicial para cancelar.
    new."clientUntil":=to_char(start_at-make_interval(mins=>least(cfg.client_notice,remaining/2)),
      'YYYY-MM-DD"T"HH24:MI');
    new."providerUntil":=to_char(start_at-make_interval(mins=>least(cfg.provider_notice,remaining/2)),
      'YYYY-MM-DD"T"HH24:MI');
  end if;
  return new;
end;
$$;
revoke all on function atempo_private.enforce_booking_rules() from public,anon,authenticated,service_role;
create trigger enforce_booking_rules before insert or update of status on atempo_private.bookings
  for each row execute function atempo_private.enforce_booking_rules();
create trigger enforce_offer_rules before insert or update of status on atempo_private.board_offers
  for each row execute function atempo_private.enforce_booking_rules();

do $integration$
declare
  src text;
  marker text;
  -- Filtrar únicamente las horas para crear solicitudes. open_slots y
  -- board_slots siguen disponibles para buscar reemplazos a última hora.
  available text:=$m$where x.work_day+x.hour_text::time >= date_trunc('minute',local_now)
            + (select make_interval(mins=>lead_minutes) from settings) and $m$;
begin
  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker:=$m$'fee',(select fee from settings),$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa la configuración en snapshot.'; end if;
  src:=replace(src,marker,marker||$m$
    'rules',(select jsonb_build_object('lead',lead_minutes,'client',client_notice,'provider',provider_notice)
      from settings),$m$);
  marker:=$m$where not exists (select 1 from bookings mine where mine."clientId"=me.id$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa los horarios del catálogo.'; end if;
  src:=replace(src,marker,available||substr(marker,7));
  marker:=$m$to_jsonb(v)-'review_id'$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa los datos de reserva en snapshot.'; end if;
  execute replace(src,marker,marker||$m$-case when v."clientUntil" is null
      then array['clientUntil','providerUntil'] else array[]::text[] end$m$);

  src:=pg_get_functiondef('atempo_private.board_state(atempo_private.profiles,timestamp)'::regprocedure);
  marker:=$m$where not exists(select 1 from bookings b where b."clientId"=me.id$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa los horarios del mural.'; end if;
  execute replace(src,marker,available||substr(marker,7));

  -- La misma rama administrativa de mutate mantiene autorización, cuota,
  -- validación de sesión y registro de la acción autenticada en atempo_act.
  src:=pg_get_functiondef('atempo_private.mutate(jsonb)'::regprocedure);
  marker:=$m$elsif task='fee' then$m$;
  if strpos(src,$m$elsif me.role<>'admin' then$m$)=0
    or strpos(src,marker)<=strpos(src,$m$elsif me.role<>'admin' then$m$) then
    raise exception 'Revisa los permisos de administración en mutate.';
  end if;
  execute replace(src,marker,$m$elsif task='bookingRules' then
    if payload-array['type','lead','client','provider']<>'{}'::jsonb or exists (
      select 1 from unnest(array['lead','client','provider']) as fields(k)
      where jsonb_typeof(payload->k) is distinct from 'number' or (payload->>k) !~ '^[0-9]{1,5}$'
    ) then raise exception 'Ingresa tres plazos enteros en minutos.'; end if;
    if greatest((payload->>'lead')::int,(payload->>'client')::int,(payload->>'provider')::int)>10080 then
      raise exception 'Los plazos deben ser de 0 a 10080 minutos.';
    end if;
    update settings set lead_minutes=(payload->>'lead')::int,client_notice=(payload->>'client')::int,
      provider_notice=(payload->>'provider')::int where id=1;
  $m$||marker);

  src:=pg_get_functiondef('public.atempo_track(text,text,uuid,jsonb)'::regprocedure);
  marker:=$m$source_in='demo' and k='action' and e in ($m$;
  if strpos(src,marker)=0 or strpos(src,$m$'weeklySettings'$m$)=0 then
    raise exception 'Revisa los eventos de demo de 012.';
  end if;
  execute replace(src,marker,marker||$m$'bookingRules',$m$);
end;
$integration$;
notify pgrst,'reload schema';
commit;
