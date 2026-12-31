-- Solo para bases efímeras de pruebas. Simula Auth y registra los horarios de cron.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to authenticated, anon, service_role;
create table auth.users (
  id uuid primary key, aud text, role text, email text, email_confirmed_at timestamptz,
  created_at timestamptz, updated_at timestamptz, raw_user_meta_data jsonb, raw_app_meta_data jsonb,
  is_anonymous boolean not null default false, banned_until timestamptz, deleted_at timestamptz
);
create table auth.sessions (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz, not_after timestamptz
);
-- Solo aquí simulamos Auth para los contratos que históricamente indicaban
-- un sub. Un JWT explícito, aunque esté incompleto, nunca se rellena.
create function auth.fixture_session() returns trigger language plpgsql as $$
begin
  insert into auth.sessions(id,user_id,created_at) values(gen_random_uuid(),new.id,now());
  return new;
end $$;
create trigger fixture_session after insert on auth.users for each row
  when (current_setting('sengo_tests.explicit_sessions',true) is distinct from 'on')
  execute function auth.fixture_session();
create function auth.jwt() returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,(
    select jsonb_build_object('sub',s.user_id,'session_id',s.id,'role','authenticated',
      'exp',floor(extract(epoch from s.created_at))+3600)
    from auth.sessions s
    where current_setting('sengo_tests.explicit_sessions',true) is distinct from 'on'
      and s.user_id::text=current_setting('request.jwt.claim.sub',true)
  ))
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
