-- Sengo QA · ejecutar completo como propietario después de 006.
-- Solo se escriben cuentas, perfiles, avisos y una comuna ficticios.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  titular uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  client_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  booking text := 'QA-'||gen_random_uuid();
  alias_qa text := 'qa_'||left(replace(titular::text,'-',''),16);
begin
  perform set_config('sengo_test.titular',titular::text,true);
  perform set_config('sengo_test.other_id',other_id::text,true);
  perform set_config('sengo_test.client_id',client_id::text,true);
  perform set_config('sengo_test.admin_id',admin_id::text,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now()
    from unnest(array[titular,other_id]) as t(id);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (titular,'provider','Prestador QA','+56900000001','1980-01-01',false,true,null),
    (other_id,'client','Otra cuenta','+56900000002','1980-01-01',true,false,null),
    (client_id,'client','Cliente QA','+56900000001','1980-01-01',true,false,titular),
    (admin_id,'admin','Administrador QA','+56900000001','1980-01-01',true,false,titular);
  insert into atempo_private.bookings(id,"clientId","serviceId","areaId","date","time",price,commission,card)
    values(booking,client_id,'s1','area1',current_date+1,'10:00',24990,2999,'credit');
  insert into atempo_private.notices("userId","bookingId",subject,body)
    values(titular,booking,'Prestador','Aviso pendiente'),(client_id,booking,'Cliente','Aviso pendiente');
  update auth.users set email=alias_qa||'@piloto.atempo.invalid',
    raw_app_meta_data=jsonb_build_object('atempo_handle',alias_qa) where id=titular;
  insert into atempo_private.web_accounts(account_id,handle,recovery_hash)
    values(titular,alias_qa,repeat('a',64));
  if public.atempo_web('exchange',alias_qa,repeat('a',64),repeat('b',64),null)<>'invalid' then
    raise exception 'La cuenta con administración pudo recuperar la clave con el código.';
  end if;
end;
$fixtures$;

set local role authenticated;
do $contracts$
declare
  titular text := current_setting('sengo_test.titular');
  client_id text := current_setting('sengo_test.client_id');
  admin_id text := current_setting('sengo_test.admin_id');
  add_area jsonb := jsonb_build_object('type','area','active',true,'name','QA '||titular);
  s jsonb;
  zone text;
begin
  if has_function_privilege('anon','public.atempo_as(text,jsonb)','EXECUTE')
     or has_table_privilege(current_user,'atempo_private.profiles','INSERT,UPDATE,DELETE') then
    raise exception 'Permisos de selección de perfil expuestos.';
  end if;
  perform set_config('request.jwt.claim.sub',titular,true);
  s := public.atempo_state();
  if s->>'actorId' is distinct from titular or s->>'accountId' is distinct from titular
     or (s->'qaRoles' ?& array['client','provider','admin']) is not true then
    raise exception 'Falta el perfil principal o alguno de sus tres roles.';
  end if;
  begin
    perform public.atempo_as('inventado');
    raise exception using errcode='P0099',message='Se admitió un rol inválido.';
  exception when sqlstate 'P0001' then null; end;
  begin
    perform public.atempo_as('client',add_area);
    raise exception using errcode='P0099',message='El cliente pudo administrar comunas.';
  exception when sqlstate 'P0001' then null; end;
  s := public.atempo_as('client','{"type":"read"}')->'state';
  if s->>'actorId' is distinct from client_id or s->>'accountId' is distinct from titular
     or s#>>'{notices,0,read}' is distinct from 'true' or jsonb_array_length(s->'users')<>1 then
    raise exception 'La lectura no quedó aislada en el perfil cliente.';
  end if;
  s := public.atempo_as('admin',add_area);
  zone := s->>'id';
  if zone is null or s#>>'{state,actorId}' is distinct from admin_id
     or s#>>'{state,accountId}' is distinct from titular then
    raise exception 'No se creó la comuna desde el perfil administrativo.';
  end if;
  if public.atempo_state()->>'actorId' is distinct from titular or auth.uid()::text is distinct from titular then
    raise exception 'El rol seleccionado persistió tras la acción.';
  end if;
  s := public.atempo_as('client');
  if s->>'actorId' is distinct from client_id or s#>>'{notices,0,read}' is distinct from 'true'
     or not exists(select 1 from jsonb_array_elements(s->'areas') a where a->>'id'=zone) then
    raise exception 'Al volver a cliente se perdió el aviso leído o la nueva comuna.';
  end if;
  s := public.atempo_as('provider');
  if s->>'actorId' is distinct from titular or s#>>'{notices,0,read}' is distinct from 'false'
     or s#>>'{users,0,verified}' is distinct from 'false' then
    raise exception 'Se alteró el perfil original del prestador.';
  end if;
end;
$contracts$;

reset role;
update atempo_private.profiles set qa_switch=false where id=current_setting('sengo_test.titular')::uuid;
set local role authenticated;
do $denied$
declare
  who text;
begin
  foreach who in array array[current_setting('sengo_test.other_id'),current_setting('sengo_test.titular')] loop
    perform set_config('request.jwt.claim.sub',who,true);
    if public.atempo_state() ?| array['qaRoles','accountId'] then raise exception 'Selector activo sin permiso.'; end if;
    begin
      perform public.atempo_as('admin');
      raise exception using errcode='P0099',message='Acceso administrativo sin permiso o tras revocación.';
    exception when sqlstate 'P0001' then null; end;
    begin
      perform public.atempo_as('admin',jsonb_build_object('type','area','active',true,'name','Otra '||who));
      raise exception using errcode='P0099',message='Acción administrativa sin permiso o tras revocación.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
end;
$denied$;
select 'Sengo QA · selección, aislamiento de perfiles y revocación correctos' as resultado;
rollback;
