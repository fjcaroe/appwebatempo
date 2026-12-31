#!/usr/bin/env bash
# P06. Linux o WSL con PostgreSQL, auto_explain y Python 3. Sin red ni bases existentes.
set -euo pipefail
cd "$(dirname "$0")/.."
for program in initdb pg_ctl psql python3; do command -v "$program" >/dev/null; done
umask 077
work=$(mktemp -d /tmp/sengo-board.XXXXXXXX)
for name in ${!PG@}; do unset "$name"; done
export PGHOST="$work" PGUSER=postgres PGDATABASE=postgres PGCONNECT_TIMEOUT=4
cleanup() {
  if [[ -f "$work/db/postmaster.pid" ]]; then
    pg_ctl -D "$work/db" -m fast -w stop >/dev/null || return 1
  fi
  if [[ "$work" =~ ^/tmp/sengo-board\.[a-zA-Z0-9]{8}$ && "$(realpath "$work")" == "$work" ]]; then
    rm -rf -- "$work"
  fi
}
trap cleanup EXIT
initdb -U postgres -D "$work/db" --auth-local=trust --auth-host=reject --no-sync --locale=C.UTF-8 >/dev/null
pg_ctl -D "$work/db" -l "$work/server.log" \
  -o "-k $work -c listen_addresses= -c jit=off -c statement_timeout=60000" -w start >/dev/null
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
sql -f scripts/fixtures/supabase.sql
candidate=''
for migration in supabase/migrations/*.sql; do
  if [[ "$migration" == *_018_*.sql ]]; then candidate="$migration"; break; fi
  sed '/^create extension if not exists pg_cron with schema pg_catalog;$/d' "$migration" | sql >/dev/null
done

# Misma distribución que scripts/measure-capacity.mjs. Reservas en días
# consecutivos desde el octavo, repartidas 1+2+3+4 entre cuatro clientes.
sql <<'SQL'
create table bench_people as
  select gen_random_uuid() id,n,case when n<=80 then 'client' when n<=100 then 'provider' else 'admin' end role
  from generate_series(1,101) n;
insert into auth.users(id,email) select id,id::text||'@example.test' from bench_people;
insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
  select id,role,'Prueba '||n,'+56900000001','1990-01-01',true,
    case when role='provider' then
      '{"title":"Prueba","bio":"Perfil ficticio de capacidad.","years":1,"photo":"","areaIds":["area1"],
        "serviceIds":["s1"],"days":[1,2,3,4,5,6,7],"start":"09:00","end":"11:00"}'::jsonb end
  from bench_people;
insert into atempo_private.board_posts(provider_id,area_id,title,description,created_at)
  select id,'area1','Aviso de prueba','Servicio ficticio para mediciones.',now()-n*interval '1 second'
  from bench_people where role='provider';
with added as (
  insert into atempo_private.bookings("clientId","providerId","serviceId","areaId","date","time",
    price,commission,card,status)
  select c.id,p.id,'s1','area1',(now() at time zone 'America/Santiago')::date+8+
    (array[0,1,3,6])[(c.n-1)%4+1]+day_offset,'09:00',24990,2999,'debit','accepted'
  from bench_people c join bench_people p on p.n=81+(c.n-1)/4
  cross join lateral generate_series(0,(c.n-1)%4) day_offset where c.role='client'
  returning id,"clientId","providerId"
)
insert into atempo_private.notices("userId","bookingId",subject,body)
  select recipient,id,'Reserva confirmada · '||id,'Confirmación de prueba.'
  from added cross join lateral unnest(array["clientId","providerId"]) recipient;
analyze;
select 'PostgreSQL '||current_setting('server_version')||' · 20 prestadores, 80 clientes, 1 administrador, '||
  count(*)||' reservas' from atempo_private.bookings;
-- El estado del mural acepta hora civil explícita. Guardar el JSON de
-- todos los roles antes de aplicar la migración, sin imprimirlo.
create table reference_board as
  select p.id,t.stamp,atempo_private.board_state(p,t.stamp) as original
  from atempo_private.profiles p cross join (select
    (now() at time zone 'America/Santiago')::date+time '08:00' as stamp) t;
SQL

measure() {
  local version="$1"
  sql -v version="$version" <<'SQL'
select id as customer from bench_people where n=1 \gset
create function pg_temp.sample() returns numeric language plpgsql security invoker as $$
declare
  start_at timestamptz:=clock_timestamp();
  data jsonb:=public.atempo_state();
  elapsed numeric:=1000*extract(epoch from clock_timestamp()-start_at);
begin
  if data->>'actorId' is distinct from auth.uid()::text
    or jsonb_array_length(data->'bookings') is distinct from 1
    or jsonb_array_length(data#>'{board,posts}') is distinct from 20 then
    raise exception 'La agenda del cliente no contiene el volumen esperado.';
  end if;
  return elapsed;
end $$;
set role authenticated;
set request.jwt.claim.sub=:'customer';
do $$ begin for i in 1..5 loop perform pg_temp.sample(); end loop; end $$;
with samples as materialized (select pg_temp.sample() ms from generate_series(1,40))
select :'version'||' · 40 RPC de cliente · p50 '||round(percentile_disc(0.5) within group(order by ms),3)
  ||' ms · p95 '||round(percentile_disc(0.95) within group(order by ms),3)||' ms' from samples;
SQL
  # Registrar el plan de la función SQL anidada en otra conexión para que
  # la instrumentación no afecte los percentiles. Solo se muestran agregados.
  sql 2>"$work/plan" <<'SQL'
load 'auto_explain';
set client_min_messages=log;
set auto_explain.log_nested_statements=on;
set auto_explain.log_format=json;
set auto_explain.log_analyze=on;
set auto_explain.log_buffers=on;
set auto_explain.log_timing=off;
set auto_explain.log_min_duration=0;
select octet_length(atempo_private.board_state(p,r.stamp)::text) as bytes
from atempo_private.profiles p join reference_board r using(id)
join bench_people b using(id) where b.n=1 \gset
SQL
  python3 - "$work/plan" <<'PY'
import json, re, sys
from pathlib import Path

def nodes(plan):
    yield plan
    for child in plan.get('Plans', []):
        yield from nodes(child)

text = Path(sys.argv[1]).read_text()
for match in re.finditer(r'duration:\s*([\d.]+) ms\s+plan:\s*', text):
    data, _ = json.JSONDecoder().raw_decode(text, match.end())
    if 'basePrice' not in data['Query Text']:
        continue
    plan = data['Plan']
    print(f"Mural · {match[1]} ms · costo estimado {plan['Total Cost']} · bloques en memoria {plan['Shared Hit Blocks']}")
    for node in nodes(plan):
        name = node.get('Function Name') or node.get('Relation Name')
        if name in ('bookings', 'board_posts', 'board_slots', 'generate_series'):
            print(f"  {node['Node Type']} {name} · ciclos {node['Actual Loops']} · filas/ciclo {node['Actual Rows']}")
    break
else:
    raise SystemExit('No se encontró el plan de board_state en auto_explain.')
PY
}

measure 017
[[ -n "$candidate" ]] || { echo 'Falta migración 018.' >&2; exit 1; }
sql -f "$candidate" >/dev/null
measure 018
sql <<'SQL'
do $$
begin
  if (select count(*) from reference_board)<>101 or exists(
    select 1 from reference_board r left join atempo_private.profiles p using(id)
    where p.id is null or atempo_private.board_state(p,r.stamp) is distinct from r.original
  ) then raise exception 'Cambió el JSON del mural entre 017 y 018.'; end if;
end $$;
select 'JSON del mural idéntico para 101 perfiles a la misma hora de Santiago.';
SQL
