-- Atempo QA · acceso web para alias exclusivos del piloto.
-- Ejecutar después de 002. No modifica la configuración de correo ni las tablas de Auth.
begin;
set local lock_timeout='5s';

create table atempo_private.web_accounts (
  account_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z][a-z0-9_]{3,23}$'),
  recovery_hash text not null check (recovery_hash ~ '^[a-f0-9]{64}$'),
  changed_at timestamptz not null default now()
);
create table atempo_private.web_quota (
  operation text primary key check(operation in ('signup','recover')),
  period timestamptz not null,
  total integer not null
);
alter table atempo_private.web_accounts enable row level security;
alter table atempo_private.web_quota enable row level security;
revoke all on atempo_private.web_accounts, atempo_private.web_quota from public,anon,authenticated;

-- Solo la función de servidor gestiona el respaldo. Un código consumido no puede
-- competir con otra recuperación. Las cuentas históricas y el administrador se excluyen.
create function atempo_private.web_access(op text, handle_in text, current_hash text, next_hash text, account uuid)
returns text language plpgsql volatile security definer
set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  slot timestamptz := date_trunc('minute', now());
  n integer;
  uid uuid;
begin
  if op in ('signup','recover') then
    insert into web_quota as q(operation,period,total) values(op,slot,1)
    on conflict(operation) do update set period=slot,
      total=case when q.period=slot then q.total+1 else 1 end returning total into n;
    return case when n<=case when op='signup' then 12 else 40 end then 'ok' else 'limit' end;
  end if;
  if coalesce(handle_in,'') !~ '^[a-z][a-z0-9_]{3,23}$' or
     coalesce(next_hash,'') !~ '^[a-f0-9]{64}$' then return 'invalid'; end if;
  if op='bind' then
    insert into web_accounts(account_id,handle,recovery_hash)
      select u.id,handle_in,next_hash from auth.users u where u.id=account
        and u.email=handle_in||'@piloto.atempo.invalid'
        and u.raw_app_meta_data->>'atempo_handle'=handle_in
        and not exists(select 1 from profiles p where p.id=u.id and p.role='admin')
      on conflict do nothing returning account_id into uid;
  elsif op='exchange' and current_hash<>next_hash then
    update web_accounts w set recovery_hash=next_hash,changed_at=clock_timestamp()
      from auth.users u where w.account_id=u.id and w.handle=handle_in
        and u.email=handle_in||'@piloto.atempo.invalid'
        and u.raw_app_meta_data->>'atempo_handle'=handle_in
        and w.recovery_hash=current_hash
        and not exists(select 1 from profiles p where p.id=u.id and p.role='admin')
      returning w.account_id into uid;
  end if;
  return coalesce(uid::text,'invalid');
end;
$$;
create function public.atempo_web(op text, handle_in text, current_hash text, next_hash text, account uuid)
returns text language sql volatile security invoker set search_path='' as $$
  select atempo_private.web_access($1,$2,$3,$4,$5)
$$;
revoke all on function atempo_private.web_access(text,text,text,text,uuid),
  public.atempo_web(text,text,text,text,uuid) from public,anon,authenticated;
grant usage on schema atempo_private to service_role;
grant execute on function atempo_private.web_access(text,text,text,text,uuid),
  public.atempo_web(text,text,text,text,uuid) to service_role;

-- Impide usar el token anterior tras cambiar la contraseña, incluso antes de su vencimiento.
create function atempo_private.check_access() returns void
language plpgsql stable security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  if auth.uid() is null or not exists (
    select 1 from auth.users u where u.id=auth.uid()
      and coalesce(u.raw_app_meta_data->>'atempo_generation','') =
          coalesce(auth.jwt()->'app_metadata'->>'atempo_generation','')
      and (auth.jwt()->>'session_id' is null or exists(
        select 1 from auth.sessions s where s.user_id=u.id and s.id::text=auth.jwt()->>'session_id'
      ))
  ) then raise sqlstate 'PT401' using message='Sesión terminada.'; end if;
end;
$$;
revoke all on function atempo_private.check_access() from public,anon,authenticated;
grant execute on function atempo_private.check_access() to authenticated;

create or replace function public.atempo_state() returns jsonb language plpgsql stable security invoker
set search_path='' as $$
begin
  perform atempo_private.check_access();
  return atempo_private.snapshot();
end;
$$;
create or replace function public.atempo_act(payload jsonb) returns jsonb language plpgsql volatile security invoker
set search_path='' as $$
begin
  perform atempo_private.check_access();
  if payload->>'type'='professional' then return atempo_private.save_professional(payload); end if;
  return atempo_private.mutate(payload);
end;
$$;
notify pgrst,'reload schema';
commit;
