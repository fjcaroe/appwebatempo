#!/usr/bin/env bash
# P02. Requiere PostgreSQL local en Linux o WSL. Nunca usa una base existente.
set -euo pipefail
cd "$(dirname "$0")/.."
for program in initdb pg_ctl psql; do command -v "$program" >/dev/null; done
umask 077
work=$(mktemp -d /tmp/sengo-pg.XXXXXXXX)
# No heredar un servicio, host, opciones o contraseña del equipo.
for name in ${!PG@}; do unset "$name"; done
export PGHOST="$work" PGUSER=postgres PGDATABASE=postgres PGCONNECT_TIMEOUT=4
cleanup() {
  if [[ -f "$work/db/postmaster.pid" ]]; then
    pg_ctl -D "$work/db" -m fast -w stop >/dev/null || return 1
  fi
  if [[ "$work" =~ ^/tmp/sengo-pg\.[a-zA-Z0-9]{8}$ && ! -L "$work" ]]; then
    rm -rf -- "$work"
  fi
}
trap cleanup EXIT
initdb -U postgres -D "$work/db" --auth-local=trust --auth-host=reject --no-sync --locale=C.UTF-8 >/dev/null
pg_ctl -D "$work/db" -l "$work/server.log" -o "-k $work -c listen_addresses= -c jit=off -c statement_timeout=20000" -w start >/dev/null
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
sql -f scripts/fixtures/supabase.sql
for migration in supabase/migrations/*.sql; do
  # La misma sustitución de pg_cron que en PGlite.
  sed '/^create extension if not exists pg_cron with schema pg_catalog;$/d' "$migration" | sql >/dev/null
done
sql -f supabase/tests/session_access.sql -f supabase/tests/board_cancellation.sql
sql <<'SQL'
insert into auth.users(id,email)
  select id, id::text||'@example.test' from (select gen_random_uuid() id from generate_series(1,3)) a;
insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
  select id,case when n=1 then 'client' else 'provider' end,'Prueba '||n,
    '+5690000000'||n,'1990-01-01',true,case when n>1 then
    '{"areaIds":["area1"],"serviceIds":["s1"],"days":[1,2,3,4,5,6,7],"start":"09:00","end":"12:00"}'::jsonb end
    from (select id,row_number() over(order by id) n from auth.users) a;
select id as customer from atempo_private.profiles where role='client' \gset
set role authenticated;
set request.jwt.claim.sub=:'customer';
select public.atempo_act(jsonb_build_object('type','book','serviceId','s1','areaId','area1',
  'date',(now() at time zone 'America/Santiago')::date+8,'time','10:00','card','debit','price',24990))->>'id' as code \gset
SQL

# La primera transacción no confirma hasta observar a la segunda esperando
# el bloqueo. Así se comprueba concurrencia real, sin adivinar demoras.
sql <<'SQL' &
begin;
select id as worker from atempo_private.profiles where name='Prueba 2' \gset
select id as booking from atempo_private.bookings \gset
set local role authenticated;
set local request.jwt.claim.sub=:'worker';
select public.atempo_act(jsonb_build_object('type','accept','id',:'booking'))->'state' as result \gset
reset role;
set local application_name='sengo-primero';
do $$
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='sengo-segundo'
      and pg_backend_pid()=any(pg_blocking_pids(pid)));
    perform pg_sleep(0.02);
  end loop;
end $$;
commit;
SQL
first=$!
sql <<'SQL'
set application_name='sengo-segundo';
do $$
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='sengo-primero');
    perform pg_sleep(0.02);
  end loop;
end $$;
select id as worker from atempo_private.profiles where name='Prueba 3' \gset
select id as booking from atempo_private.bookings \gset
set role authenticated;
set request.jwt.claim.sub=:'worker';
set sengo_test.booking=:'booking';
do $$
declare code text:=current_setting('sengo_test.booking');
begin
  if not exists(select from jsonb_array_elements(public.atempo_state()->'bookings') b
       where b->>'id'=code and b->>'status'='pending' and b->>'clientId'='' and not b ? 'card')
    then raise exception 'El segundo prestador no recibió una solicitud privada pendiente.'; end if;
  begin
    perform public.atempo_act(jsonb_build_object('type','accept','id',code));
    raise exception using errcode='P0099', message='Se admitió una segunda aceptación.';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'La reserva ya no está disponible.' then raise; end if;
  end;
end $$;
SQL
wait "$first"
sql <<'SQL'
do $$
declare b atempo_private.bookings;
begin
  select * into strict b from atempo_private.bookings;
  if b.status<>'accepted' or b."providerId" is distinct from
      (select id from atempo_private.profiles where name='Prueba 2')
    or (select count(*) from atempo_private.activity_log where booking_ref=b.id and event_name='accept')<>1
    or (select count(*) from atempo_private.notices where "bookingId"=b.id and "userId"=b."clientId")<>1
    then raise exception 'Asignación, auditoría o notificación duplicada.'; end if;
  perform set_config('sengo_test.first',b."providerId"::text,false);
  perform set_config('sengo_test.second',(select id::text from atempo_private.profiles where name='Prueba 3'),false);
  perform set_config('sengo_test.booking',b.id,false);
  perform set_config('sengo_test.client',b."clientId"::text,false);
end $$;
set role authenticated;
do $$
declare
  code text:=current_setting('sengo_test.booking');
  accepting jsonb:=jsonb_build_object('type','accept','id',code);
  original jsonb;
  replacement jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.client'),true);
  select b into strict original from jsonb_array_elements(public.atempo_state()->'bookings') b where b->>'id'=code;
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.first'),true);
  perform public.atempo_act(jsonb_build_object('type','cancel','id',code));
  if exists(select from jsonb_array_elements(public.atempo_state()->'bookings') b where b->>'id'=code)
    then raise exception 'El prestador que renunció conservó acceso a la reserva.'; end if;
  begin
    perform public.atempo_act(accepting);
    raise exception using errcode='P0099',message='El prestador que renunció pudo reasignarse.';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'Esta solicitud ya no está disponible en tu agenda.' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.second'),true);
  if not exists(select from jsonb_array_elements(public.atempo_state()->'bookings') b
      where b->>'id'=code and b->>'replacement'='true' and b->>'status'='pending')
    then raise exception 'La solicitud no pasó a reemplazo.'; end if;
  perform public.atempo_act(accepting);
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.client'),true);
  select b into strict replacement from jsonb_array_elements(public.atempo_state()->'bookings') b where b->>'id'=code;
  if replacement->>'providerId' is distinct from current_setting('sengo_test.second')
    or replacement-'providerId' is distinct from original-'providerId'
    then raise exception 'El reemplazo cambió las condiciones originales.'; end if;
end $$;
select 'P02 correcto en PostgreSQL '||current_setting('server_version')||' · una asignación, renuncia y reemplazo';
SQL
