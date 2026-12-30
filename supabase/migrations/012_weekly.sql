-- Sengo QA · después de 011. Solo simulación en PostgreSQL, sin llamadas externas.
begin;
set local lock_timeout='5s';

-- Valores iniciales de prueba. Día ISO y hora civil de Santiago.
alter table atempo_private.settings
  add column payout_day smallint not null default 4 check (payout_day between 1 and 7),
  add column payout_hour smallint not null default 9 check (payout_hour between 0 and 23);

create function atempo_private.next_payout(local_stamp timestamp,run_day int,run_hour int)
returns date language sql immutable strict security invoker set search_path=pg_catalog as $$
  select due + case when local_stamp < due + make_time(run_hour,0,0) then 0 else 7 end
  from (select date_trunc('week',local_stamp)::date + (run_day-1) as due) d
$$;
revoke all on function atempo_private.next_payout(timestamp,int,int) from public,anon,authenticated,service_role;

-- Solo las finalizaciones posteriores a esta migración reciben una fecha.
-- La semana completa de lunes a domingo se liquida en la semana siguiente.
alter table atempo_private.bookings
  add column "payoutDue" date,
  add column "paidAt" timestamptz,
  add column "payoutMode" text check ("payoutMode" in ('manual','weekly')),
  add constraint payout_consistent check (
    ("payoutDue" is null or status='completed') and
    (("payoutMode" is null and "paidAt" is null) or
      (paid and "payoutMode" is not null and "paidAt" is not null)) and
    ("payoutMode" is distinct from 'weekly' or "payoutDue" is not null)
  );
create index payout_due on atempo_private.bookings("payoutDue")
  where status='completed' and not paid and "payoutDue" is not null;

create table atempo_private.payout_entries (
  booking_id text primary key references atempo_private.bookings(id),
  provider_id uuid not null references atempo_private.profiles(id),
  mode text not null check (mode in ('weekly','manual')),
  settled_at timestamptz not null,
  due_on date,
  gross int not null check (gross>0),
  commission int not null check (commission between 0 and gross),
  net int generated always as (gross-commission) stored
);
alter table atempo_private.payout_entries enable row level security;
revoke all on atempo_private.payout_entries from public,anon,authenticated,service_role;

create function atempo_private.prepare_payout() returns trigger
language plpgsql security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  if new.status='completed' and (tg_op='INSERT' or old.status<>'completed') then
    select date_trunc('week',new."completedAt" at time zone 'America/Santiago')::date + 6 + payout_day
      into strict new."payoutDue" from settings for share;
  end if;
  if tg_op='UPDATE' and old.paid and not new.paid then
    raise exception 'La reserva ya se liquidó.';
  end if;
  if new.paid and (tg_op='INSERT' or not old.paid) then
    new."payoutMode":=coalesce(new."payoutMode",'manual');
    new."paidAt":=coalesce(new."paidAt",clock_timestamp());
  end if;
  return new;
end;
$$;
revoke all on function atempo_private.prepare_payout() from public,anon,authenticated,service_role;
create trigger payout_prepare before insert or update of status,paid on atempo_private.bookings
  for each row execute function atempo_private.prepare_payout();

-- El pago manual de 005 usa el mismo cambio de estado que la tarea semanal.
-- Una validación de lote fallida revierte también el comprobante y el aviso.
create function atempo_private.record_payout() returns trigger
language plpgsql security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  insert into payout_entries(booking_id,provider_id,mode,settled_at,due_on,gross,commission)
    values(new.id,new."providerId",new."payoutMode",new."paidAt",new."payoutDue",new.price,new.commission);
  insert into notices("userId","bookingId",subject,body)
    values(new."providerId",new.id,'Liquidación simulada · '||new.id,
      case when new."payoutMode"='weekly' then 'Cierre semanal automático.' else 'Registro manual.' end ||
      ' Líquido de $'||translate(to_char(new.price-new.commission,'FM9,999,999,990'),',','.')||
      ' tras descontar la comisión por usar Sengo. No se transfirió dinero real.');
  return new;
end;
$$;
revoke all on function atempo_private.record_payout() from public,anon,authenticated,service_role;
create trigger payout_receipt after update of paid on atempo_private.bookings
  for each row when (new.paid and not old.paid) execute function atempo_private.record_payout();

-- Solo la tarea de sistema puede registrar una acción del piloto sin un titular.
-- Se conserva la restricción anterior para el resto de los eventos.
do $migration$
declare
  guard name;
  original text;
  src text;
  marker text;
begin
  select conname,pg_get_expr(conbin,conrelid) into strict guard,original
    from pg_constraint where conrelid='atempo_private.activity_log'::regclass and contype='c'
      and pg_get_expr(conbin,conrelid) like '%account_id%'
      and pg_get_expr(conbin,conrelid) like '%profile_id%';
  execute format($check$
    alter table atempo_private.activity_log drop constraint %I,
      add constraint activity_actor check (
        (event_name<>'autoPayout' and (%s))
        or (event_name='autoPayout' and source='pilot' and kind='action' and actor_role='admin'
          and account_id is null and profile_id is null and booking_ref is not null)
      )$check$,guard,original);

  src:=pg_get_functiondef('public.atempo_activity(text,integer,text,text,text,bigint)'::regprocedure);
  marker:=$m$case when l.source='pilot' then coalesce(w.handle,$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa el alias en atempo_activity.'; end if;
  src:=replace(src,marker,$m$case when l.event_name='autoPayout' then 'sistema'
    when l.source='pilot' then coalesce(w.handle,$m$);
  marker:=$m$'visits',count(distinct (source,short_visit)),$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa las sesiones en atempo_activity.'; end if;
  execute replace(src,marker,$m$'visits',count(distinct (source,short_visit))
    filter(where event_name<>'autoPayout'),$m$);

  -- La hora de referencia del navegador se obtiene del servidor.
  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker:=$m$'now',to_char(local_now,'HH24:MI'),$m$;
  if strpos(src,marker)=0 then raise exception 'Revisa la hora en snapshot.'; end if;
  execute replace(src,marker,marker||$m$
    'weekly',(select jsonb_build_object('day',payout_day,'hour',payout_hour) from settings),
    'weeklyPayout',case when me.role in ('provider','admin') then (select jsonb_build_object(
      'nextDate',atempo_private.next_payout(local_now,payout_day,payout_hour),
      'hour',lpad(payout_hour::text,2,'0')||':00') from settings) end,$m$);

  -- La rama de administración conserva el control de acceso de mutate,
  -- la auditoría y los límites de atempo_act. No reabre pagos ni asigna
  -- fechas a reservas anteriores a la activación de esta automatización.
  src:=pg_get_functiondef('atempo_private.mutate(jsonb)'::regprocedure);
  marker:=$m$elsif task='fee' then$m$;
  if strpos(src,marker)=0 or strpos(src,$m$elsif me.role<>'admin' then$m$)=0 then
    raise exception 'Revisa los permisos de administración en mutate.';
  end if;
  execute replace(src,marker,$m$elsif task='weeklySettings' then
    if jsonb_typeof(payload->'day') is distinct from 'number' or payload->>'day' !~ '^[1-7]$'
      or jsonb_typeof(payload->'hour') is distinct from 'number' or payload->>'hour' !~ '^([0-9]|1[0-9]|2[0-3])$'
      or payload - array['type','day','hour'] <> '{}'::jsonb then
      raise exception 'Elige un día de la semana y una hora entera de 0 a 23.';
    end if;
    update settings set payout_day=(payload->>'day')::int,payout_hour=(payload->>'hour')::int
      where (payout_day,payout_hour) is distinct from ((payload->>'day')::int,(payload->>'hour')::int);
    if found then
      update bookings v set "payoutDue"=greatest(
        date_trunc('week',v."completedAt" at time zone 'America/Santiago')::date + 6 + s.payout_day,
        atempo_private.next_payout(local_now,s.payout_day,s.payout_hour))
        from settings s where v.status='completed' and not v.paid and v."payoutDue" is not null;
    end if;
  $m$||marker);

  src:=pg_get_functiondef('public.atempo_track(text,text,uuid,jsonb)'::regprocedure);
  marker:=$m$source_in='demo' and k='action' and e in ($m$;
  if strpos(src,marker)=0 then raise exception 'Revisa los eventos de demo.'; end if;
  execute replace(src,marker,marker||$m$'weeklySettings',$m$);
end;
$migration$;

-- Revisión horaria para respetar el horario de Chile y recuperar un corte
-- omitido durante una pausa. La condición se vuelve a evaluar bajo bloqueo
-- de fila si una liquidación manual concurre con la automática.
create function atempo_private.settle_weekly(
  run_at timestamptz default clock_timestamp(), only_provider uuid default null
) returns integer language plpgsql volatile security invoker
set search_path=pg_catalog,atempo_private,pg_temp set lock_timeout='5s' as $$
declare
  local_stamp timestamp:=run_at at time zone 'America/Santiago';
  cutoff date;
  execution uuid:=gen_random_uuid();
  n integer;
begin
  if not pg_try_advisory_xact_lock(752012,1) then return 0; end if;
  select (local_stamp-make_interval(hours=>payout_hour))::date into strict cutoff from settings for share;
  with settled as (
    update bookings b set paid=true,"payoutMode"='weekly',"paidAt"=run_at
      where not b.paid and b.status='completed' and b."payoutDue" is not null and b."payoutDue"<=cutoff
        and (only_provider is null or b."providerId"=only_provider)
      returning b.id
  )
  insert into activity_log(source,visit,actor_role,kind,event_name,booking_ref)
    select 'pilot',execution,'admin','action','autoPayout',id from settled;
  get diagnostics n=row_count;
  return n;
end;
$$;
revoke all on function atempo_private.settle_weekly(timestamptz,uuid) from public,anon,authenticated,service_role;

-- Tarea propia de la base de QA. El propietario ejecuta el programa.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
select cron.schedule('sengo-qa-weekly-payout','0 * * * *','select atempo_private.settle_weekly()');
notify pgrst,'reload schema';
commit;
