-- Solo en QA, con los tres perfiles de las dos cuentas y el administrador independiente.
begin;
do $test$
declare
  first_handle constant text := current_setting('atempo.test_handle_a');
  second_handle constant text := current_setting('atempo.test_handle_b');
  account record;
  tested integer := 0;
  snapshot jsonb;
  original_claims text := coalesce(current_setting('request.jwt.claims',true),'');
  original_role text := coalesce(current_setting('atempo.qa_role',true),'');
begin
  if first_handle = second_handle or coalesce(first_handle,'')='' or coalesce(second_handle,'')='' then
    raise exception 'Se necesitan dos cuentas QA distintas.';
  end if;
  if has_table_privilege('anon','atempo_private.forecast_access','SELECT')
     or has_table_privilege('authenticated','atempo_private.forecast_access','SELECT')
     or has_function_privilege('anon','atempo_private.snapshot()','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.snapshot()','EXECUTE') then
    raise exception 'Acceso directo inesperado.';
  end if;
  for account in
    select p.id,p.account_id,p.role,p.id<>p.account_id as use_switch,
           coalesce(w.handle in (first_handle,second_handle),false) and p.role='admin' as allowed
      from atempo_private.profiles p
      left join atempo_private.web_accounts w on w.account_id=p.account_id
     where w.handle in (first_handle,second_handle) or p.role='admin'
  loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub',account.account_id)::text,true);
    perform set_config('atempo.qa_role',case when account.use_switch then account.role::text else '' end,true);
    snapshot := atempo_private.snapshot();
    if snapshot->>'actorId' is distinct from account.id::text
       or (snapshot ? 'privateForecast') is distinct from account.allowed
       or (account.allowed and snapshot#>>'{privateForecast,base,price}' is distinct from '15000') then
      raise exception 'La visibilidad del simulador no coincide con la cuenta y el perfil.';
    end if;
    tested := tested + 1;
  end loop;
  perform set_config('request.jwt.claims',original_claims,true);
  perform set_config('atempo.qa_role',original_role,true);
  if tested < 7 then raise exception 'Faltan perfiles de prueba.'; end if;
end $test$;
rollback;
