-- Ejecutar como propietario en una copia de QA. Las sesiones sintéticas no
-- emiten tokens ni conservan cambios de cuentas o cuotas tras el rollback.
begin;
create function pg_temp.forecast_session(holder uuid) returns void language plpgsql as $$
declare
  sid uuid:=gen_random_uuid();
  metadata jsonb;
begin
  select raw_app_meta_data into strict metadata from auth.users where id=holder;
  insert into auth.sessions(id,user_id,created_at,not_after)
    values(sid,holder,now(),now()+interval '5 minutes');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',holder,'role','authenticated',
    'session_id',sid,'exp',floor(extract(epoch from now()))+300,
    'app_metadata',jsonb_build_object('atempo_generation',metadata->>'atempo_generation'))::text,true);
end $$;
do $test$
declare
  first_handle constant text := current_setting('atempo.test_handle_a');
  second_handle constant text := current_setting('atempo.test_handle_b');
  u record;
  resp jsonb;
  verdict jsonb:='{}'::jsonb;
  profile text;
begin
  if first_handle = second_handle or coalesce(first_handle,'')='' or coalesce(second_handle,'')='' then
    raise exception 'Se necesitan dos cuentas QA distintas.';
  end if;
  for u in
    select case when w.handle=first_handle then 'account_a' else 'account_b' end as handle, a.id
      from atempo_private.web_accounts w join auth.users a on w.account_id=a.id
     where w.handle in (first_handle,second_handle)
  loop
    perform pg_temp.forecast_session(u.id);
    foreach profile in array array['provider','admin','client','admin','provider'] loop
      resp := public.atempo_as(profile,null);
      if (resp ? 'privateForecast') is distinct from (profile='admin') or
        not exists(select from jsonb_array_elements(resp->'users') x where x->>'id'=resp->>'actorId' and x->>'role'=profile) then raise exception 'Perfil inesperado'; end if;
      verdict:=verdict||jsonb_build_object(u.handle||'_'||profile,resp?'privateForecast');
    end loop;
    if (public.atempo_state() ? 'privateForecast') then raise exception 'Persiste al salir de administración'; end if;
  end loop;
  for u in select a.id
    from atempo_private.profiles p join auth.users a on a.id=p.account_id
    where p.role='admin' and p.id=p.account_id and not exists(select from atempo_private.forecast_access x where x.account_id=p.account_id)
  loop
    perform pg_temp.forecast_session(u.id);
    resp:=public.atempo_state();
    if resp?'privateForecast' then raise exception 'Acceso de otro administrador'; end if;
    verdict:=verdict||jsonb_build_object('other_admin',resp?'privateForecast');
  end loop;
  perform set_config('request.jwt.claims','{}',true);
  begin
    perform public.atempo_as('admin',null);
    raise exception 'Acceso sin sesión';
  exception when sqlstate 'PT401' then
    verdict:=verdict||jsonb_build_object('no_session','401');
  end;
  if verdict is distinct from '{"no_session":"401","other_admin":false,"account_b_admin":true,"account_a_admin":true,"account_b_client":false,"account_a_client":false,"account_b_provider":false,"account_a_provider":false}'::jsonb then
    raise exception 'Cobertura de perfiles incompleta o distinta de la esperada';
  end if;
  perform set_config('atempo.test_result',verdict::text,true);
end $test$;
select current_setting('atempo.test_result')::jsonb as rpc;
rollback;
