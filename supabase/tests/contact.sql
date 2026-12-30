-- Sengo QA · ejecutar como propietario después de 008. Datos ficticios.
-- La transacción revierte las filas. Los contadores de actividad pueden avanzar.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  customer uuid:=gen_random_uuid();
  legacy uuid:=gen_random_uuid();
  owner_id uuid:=gen_random_uuid();
  provider_profile uuid:=gen_random_uuid();
  service_id text:=gen_random_uuid()::text;
  area_id text:=gen_random_uuid()::text;
begin
  if has_table_privilege('anon','atempo_private.notification_contacts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     or has_table_privilege('authenticated','atempo_private.notification_contacts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     or has_table_privilege('authenticated','atempo_private.notices','SELECT,INSERT,UPDATE,DELETE')
     or has_function_privilege('authenticated','atempo_private.snapshot()','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.stamp_notice_contact()','EXECUTE')
     or has_function_privilege('anon','public.atempo_state()','EXECUTE')
     or has_function_privilege('anon','public.atempo_act(jsonb)','EXECUTE') then
    raise exception 'El contacto o los avisos tienen permisos directos.';
  end if;
  perform set_config('contact_test.customer',customer::text,true);
  perform set_config('contact_test.legacy',legacy::text,true);
  perform set_config('contact_test.owner',owner_id::text,true);
  perform set_config('contact_test.service',service_id,true);
  perform set_config('contact_test.area',area_id,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@piloto.atempo.invalid',now(),now(),now()
    from unnest(array[customer,legacy,owner_id]) u(id);
  insert into atempo_private.services(id,name,price,active) values(service_id,'Servicio '||service_id,15000,true);
  insert into atempo_private.areas(id,name,active) values(area_id,'Zona '||area_id,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (owner_id,'admin','Administración QA','+56900000003','1980-01-01',true,true,null),
    (provider_profile,'provider','Prestador QA','+56900000003','1980-01-01',true,false,owner_id);
  update atempo_private.profiles set professional=jsonb_build_object(
    'title','Prueba','bio','Solo para las pruebas de correo.',
    'serviceIds',jsonb_build_array(service_id),'areaIds',jsonb_build_array(area_id),
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','10:00','end','12:00','years',0,'photo','')
    where id=provider_profile;
end;
$fixtures$;

set local role authenticated;
do $registration$
declare
  registration jsonb:='{"type":"register","name":"Cliente QA","role":"client","birth":"1990-01-01","phone":"900000001"}';
  change_email jsonb:='{"type":"notificationEmail","contactEmail":"prueba@example.test"}';
  result jsonb;
  invalid jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('contact_test.legacy'),true);
  result:=public.atempo_act(registration);
  if result#>'{state,contactEmail}' is distinct from 'null'::jsonb then
    raise exception 'El alta compatible no debe usar el correo de autenticación.';
  end if;
  perform set_config('request.jwt.claim.sub',current_setting('contact_test.customer'),true);
  begin
    perform public.atempo_act(change_email);
    raise exception 'Se pudo cambiar el contacto sin perfil.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_act(registration||'{"contactEmail":""}'::jsonb);
    raise exception 'Se aceptó un alta con contacto vacío.';
  exception when sqlstate 'PT400' then null; end;
  result:=public.atempo_act(registration||'{"contactEmail":" Cliente.Prueba+1@Example.Test "}'::jsonb);
  if result#>>'{state,contactEmail}' is distinct from 'cliente.prueba+1@example.test'
     or public.atempo_state()->>'contactEmail' is distinct from 'cliente.prueba+1@example.test'
     or strpos((result#>'{state,users}')::text,'cliente.prueba+1@example.test')<>0 then
    raise exception 'El contacto de alta no se mantiene privado en el estado del titular.';
  end if;
  for invalid in select value from jsonb_array_elements(jsonb_build_array(
      'null'::jsonb, 'true'::jsonb, '[]'::jsonb, '   ', 'sin-arroba', 'uno..dos@example.test',
      'a@-example.test', 'cuenta@PILOTO.ATEMPO.INVALID', 'a@b', E'a@b.cl\r\nBcc:x@example.test',
      repeat('x',65)||'@example.test', 'uno@'||repeat('example.',32)||'test')) loop
    begin
      perform public.atempo_act(change_email||jsonb_build_object('contactEmail',invalid));
      raise exception 'Se admitió un formato de contacto incorrecto.';
    exception when sqlstate 'PT400' then null; end;
  end loop;
  for invalid in select value from jsonb_array_elements('[
    {"type":"notificationEmail"},
    {"type":"notificationEmail","contactEmail":"a@example.test","actorId":"otro"},
    {"type":"notificationEmail","contactEmail":"a@example.test","password":"secreto"},
    {"type":"notificationEmail","contactEmail":"a@example.test","alias":"otro"}
  ]') loop
    begin
      perform public.atempo_act(invalid);
      raise exception 'Se aceptaron datos ajenos al cambio de contacto.';
    exception when sqlstate 'PT400' then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',current_setting('contact_test.owner'),true);
  result:=public.atempo_as('provider','{"type":"notificationEmail","contactEmail":"profesional@example.test"}');
  if result#>>'{state,contactEmail}' is distinct from 'profesional@example.test'
     or public.atempo_as('admin')->>'contactEmail' is distinct from 'profesional@example.test'
     or strpos(public.atempo_state()::text,'cliente.prueba+1@example.test')>0 then
    raise exception 'Los perfiles QA no comparten el contacto del titular o se expone uno ajeno.';
  end if;
end;
$registration$;
reset role;

-- La preparación de las reservas es independiente del flujo de cobro.
do $bookings$
declare
  code text;
  h text;
begin
  foreach h in array array['10:00','11:00'] loop
    insert into atempo_private.bookings("clientId","serviceId","areaId","date","time",price,commission,card)
      values(current_setting('contact_test.customer')::uuid,current_setting('contact_test.service'),
        current_setting('contact_test.area'),(now() at time zone 'America/Santiago')::date+1,h,15000,1800,'credit')
      returning id into code;
    perform set_config(case when h='10:00' then 'contact_test.first' else 'contact_test.second' end,code,true);
  end loop;
end;
$bookings$;

set local role authenticated;
do $inbox$
declare
  customer text:=current_setting('contact_test.customer');
  owner_id text:=current_setting('contact_test.owner');
  first_id text:=current_setting('contact_test.first');
  second_id text:=current_setting('contact_test.second');
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner_id,true);
  result:=public.atempo_as('provider',jsonb_build_object('type','accept','id',first_id));
  if result#>>'{state,contactEmail}' is distinct from 'profesional@example.test'
     or strpos(result::text,'cliente.prueba+1@example.test')>0 then
    raise exception 'La aceptación expuso el contacto del cliente.';
  end if;
  perform set_config('request.jwt.claim.sub',customer,true);
  result:=public.atempo_act('{"type":"notificationEmail","contactEmail":"nuevo@example.test"}');
  if result#>>'{state,contactEmail}' is distinct from 'nuevo@example.test'
     or result#>>'{state,notices,0,mailTo}' is distinct from 'cliente.prueba+1@example.test' then
    raise exception 'El cambio de correo modificó un aviso anterior.';
  end if;
  perform set_config('request.jwt.claim.sub',owner_id,true);
  perform public.atempo_as('provider',jsonb_build_object('type','cancel','id',first_id));
  perform public.atempo_as('provider',jsonb_build_object('type','accept','id',second_id));
  perform set_config('request.jwt.claim.sub',customer,true);
  perform public.atempo_act(jsonb_build_object('type','cancel','id',second_id));
  perform public.atempo_act('{"type":"notificationEmail","contactEmail":""}');
  result:=public.atempo_act(jsonb_build_object('type','cancel','id',first_id))->'state';
  if result->'contactEmail' is distinct from 'null'::jsonb
     or strpos(result::text,'profesional@example.test')>0
     or jsonb_array_length(result->'notices') is distinct from 5
     or (select count(*) from jsonb_array_elements(result->'notices') n
         where n->>'mailTo'='nuevo@example.test')<>3
     or not exists(select 1 from jsonb_array_elements(result->'notices') n
         where n->>'subject'='Reserva cancelada · '||first_id and n->'mailTo'='null'::jsonb) then
    raise exception 'Los destinatarios del cliente son incorrectos al reemplazar, cancelar o quitar el correo.';
  end if;
  perform set_config('request.jwt.claim.sub',owner_id,true);
  result:=public.atempo_as('provider');
  if jsonb_array_length(result->'notices') is distinct from 2
     or exists(select 1 from jsonb_array_elements(result->'notices') n
         where n->>'mailTo' is distinct from 'profesional@example.test')
     or public.atempo_as('admin')->'notices' is distinct from '[]'::jsonb
     or strpos(public.atempo_as('admin')::text,'nuevo@example.test')>0 then
    raise exception 'El correo se expuso en un buzón incorrecto.';
  end if;
end;
$inbox$;
reset role;

do $audit$
begin
  if (select count(*) from atempo_private.activity_log l
      where l.account_id in (current_setting('contact_test.customer')::uuid,current_setting('contact_test.owner')::uuid)
        and l.event_name='notificationEmail')<>3
     or exists (select 1 from atempo_private.activity_log l
      where l.account_id in (current_setting('contact_test.customer')::uuid,current_setting('contact_test.owner')::uuid)
        and (to_jsonb(l)::text like '%@example.test%' or (l.event_name='notificationEmail' and l.booking_ref is not null)))
     or exists (select 1 from atempo_private.notification_contacts where account_id=current_setting('contact_test.customer')::uuid)
     or not exists (select 1 from auth.users u where u.id=current_setting('contact_test.customer')::uuid
        and u.email=u.id::text||'@piloto.atempo.invalid') then
    raise exception 'Falló la auditoría, la eliminación del contacto o la separación del acceso.';
  end if;
end;
$audit$;
select 'Sengo QA · contacto y avisos correctos' as resultado;
rollback;
