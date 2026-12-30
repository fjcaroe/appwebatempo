import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// PostgreSQL en memoria. Solo reproducimos la superficie de Supabase que usa el SQL.
// La tabla cron registra horarios, sin ejecutar tareas en segundo plano.
const supabase = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  grant usage on schema auth to authenticated, anon, service_role;
  create table auth.users (
    id uuid primary key, aud text, role text, email text, email_confirmed_at timestamptz,
    created_at timestamptz, updated_at timestamptz, raw_user_meta_data jsonb, raw_app_meta_data jsonb
  );
  create table auth.sessions (id uuid primary key, user_id uuid);
  create function auth.jwt() returns jsonb language sql stable as $$
    select nullif(current_setting('request.jwt.claims',true),'')::jsonb
  $$;
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid
  $$;
  create schema cron;
  create table cron.job (
    jobid serial primary key, jobname text unique, schedule text, command text, active boolean default true
  );
  create function cron.schedule(text,text,text) returns bigint language sql as $$
    insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid::bigint
  $$;
`

// Dos cuentas con tres perfiles y un administrador independiente sin permiso.
const forecast = `
  set atempo.test_handle_a = 'local_alpha';
  set atempo.test_handle_b = 'local_beta';
  do $fixture$
  declare
    owner_id uuid;
    admin_id uuid;
    alias_name text;
  begin
    foreach alias_name in array array['local_alpha','local_beta','local_other'] loop
      owner_id := gen_random_uuid();
      admin_id := gen_random_uuid();
      insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at,raw_app_meta_data)
        values(owner_id,'authenticated','authenticated',alias_name||'@example.test',now(),now(),now(),
          jsonb_build_object('atempo_handle',alias_name));
      if alias_name = 'local_other' then
        insert into atempo_private.profiles(id,role,name,phone,birth,verified)
          values(owner_id,'admin','Otra cuenta','+56900000003','1980-01-01',true);
        continue;
      end if;
      insert into atempo_private.web_accounts(account_id,handle,recovery_hash)
        values(owner_id,alias_name,repeat('a',64));
      insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
        (owner_id,'provider','Prestador','+56900000001','1980-01-01',true,true,null),
        (gen_random_uuid(),'client','Cliente','+56900000001','1980-01-01',true,false,owner_id),
        (admin_id,'admin','Administrador','+56900000001','1980-01-01',true,false,owner_id);
      insert into atempo_private.forecast_access(account_id,admin_id,assumptions)
        values(owner_id,admin_id,'{"base":{"price":15000}}');
    end loop;
  end $fixture$;
`

const root = new URL('../supabase/', import.meta.url)
function files(folder) {
  const found = readdirSync(new URL(folder, root)).filter(file => file.endsWith('.sql')).sort()
  if (!found.length) throw new Error('Sin archivos en ' + folder)
  return found
}

const db = new PGlite()
async function execute(name, sql) {
  try {
    await db.exec(sql)
    console.log('OK', name)
  } catch (error) {
    throw new Error([name, error.code, error.message, error.where].filter(Boolean).join(' · '))
  }
}

async function runFile(path) {
  let sql = readFileSync(new URL(path, root), 'utf8')
  if (path === 'migrations/012_weekly.sql') {
    sql = sql.replace('create extension if not exists pg_cron with schema pg_catalog;', '')
  }
  await execute(path, sql)
}

// Las dos primeras pruebas documentan contratos históricos de registro y verificación
// que cambiaron con las migraciones de acceso web y revisión de documentos.
const historical = new Map([
  ['001_atempo.sql', 'pilot.sql'],
  ['002_professional.sql', 'professional.sql'],
])
const migrations = files('migrations')
const tests = files('tests')
const pending = new Set(tests)
try {
  await execute('Entorno local', supabase)
  for (const file of migrations) {
    await runFile('migrations/' + file)
    const contract = historical.get(file)
    if (contract) {
      await runFile('tests/' + contract)
      pending.delete(contract)
    }
  }
  for (const file of ['forecast_access.sql', 'forecast_qa_roles.sql']) {
    if (!pending.delete(file)) throw new Error('Falta ' + file)
  }
  for (const file of pending) await runFile('tests/' + file)
  await execute('Cuentas de prueba', forecast)
  await runFile('tests/forecast_access.sql')
  await runFile('tests/forecast_qa_roles.sql')
  console.log(migrations.length, 'migraciones y', tests.length, 'pruebas SQL correctas')
} finally {
  await db.close()
}
