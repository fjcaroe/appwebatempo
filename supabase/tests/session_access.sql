-- Prueba transaccional de 017 con dos titulares y sesiones sintéticas.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
set local sengo_tests.explicit_sessions='on';

do $fixtures$
declare
  holder uuid:=gen_random_uuid();
  other_id uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid();
  old_sid uuid:=gen_random_uuid();
  limited_sid uuid:=gen_random_uuid();
  other_sid uuid:=gen_random_uuid();
  generation uuid:=gen_random_uuid();
  zone text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
  api_role name;
begin
  foreach api_role in array array['anon','authenticated'] loop
    if exists(select 1 from pg_class c where c.relnamespace='atempo_private'::regnamespace
        and c.relkind in ('r','p') and (not c.relrowsecurity
          or has_table_privilege(api_role,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
      or exists(select 1 from pg_proc p where p.pronamespace='atempo_private'::regnamespace
          and has_function_privilege(api_role,p.oid,'EXECUTE'))
      or has_function_privilege(api_role,'public.atempo_web(text,text,text,text,uuid)','EXECUTE') then
      raise exception 'Permisos privados directos para % o tabla sin RLS.',api_role;
    end if;
  end loop;
  if has_function_privilege('anon','public.atempo_state()','EXECUTE')
    or has_function_privilege('anon','public.atempo_act(jsonb)','EXECUTE')
    or has_function_privilege('anon','public.atempo_as(text,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.atempo_activity(text,integer,text,text,text,bigint)','EXECUTE')
    or has_function_privilege('anon','public.atempo_book_once(uuid,text,jsonb)','EXECUTE') then
    raise exception 'Una RPC privada permite el acceso anónimo.';
  end if;
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at,raw_app_meta_data)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now(),
      jsonb_build_object('atempo_generation',generation) from unnest(array[holder,other_id]) u(id);
  insert into auth.sessions(id,user_id,created_at,not_after) values
    (sid,holder,now()-interval '167 hours',null),
    (old_sid,holder,now()-interval '168 hours',null),
    (limited_sid,holder,now()-interval '10 minutes',now()-interval '1 minute'),
    (other_sid,other_id,now()-interval '1 minute',null);
  perform set_config('session_test.valid',jsonb_build_object('sub',holder,'role','authenticated',
    'session_id',sid,'exp',floor(extract(epoch from now()))+3600,
    'app_metadata',jsonb_build_object('atempo_generation',generation))::text,true);
  perform set_config('session_test.old',old_sid::text,true);
  perform set_config('session_test.limited',limited_sid::text,true);
  perform set_config('session_test.other',other_sid::text,true);
  perform set_config('session_test.worker',other_id::text,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
    values(other_id,'provider','Prestador QA','+56900000002','1980-01-01',true,jsonb_build_object(
      'title','Prueba','bio','Ficha ficticia de prueba.','years',1,'photo','',
      'areaIds',jsonb_build_array(zone),'serviceIds',jsonb_build_array(svc),
      'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','11:00'));
  perform set_config('session_test.book',jsonb_build_object('type','book','serviceId',svc,
    'areaId',zone,'date',(now() at time zone 'America/Santiago')::date+8,'time','09:00',
    'card','debit','price',15000)::text,true);
end;
$fixtures$;

set local role authenticated;
do $contracts$
declare
  valid jsonb:=current_setting('session_test.valid')::jsonb;
  invalid jsonb;
  form jsonb:='{"type":"register","name":"Cliente QA","birth":"1990-01-01","role":"client","phone":"900000001"}';
  result jsonb;
  item jsonb;
begin
  perform set_config('request.jwt.claim.sub',valid->>'sub',true);
  begin
    perform public.atempo_state();
    raise exception 'Una conexión de la API usó solo un sub sin sesión.';
  exception when sqlstate 'PT401' then null; end;
  foreach invalid in array array[
    '{}'::jsonb,valid-'session_id',valid-'exp',valid-'sub',valid-'app_metadata',
    valid||'{"session_id":"inválido"}'::jsonb,valid||'{"exp":0}'::jsonb,
    valid||'{"role":"anon"}'::jsonb,valid||'{"is_anonymous":true}'::jsonb,
    valid||jsonb_build_object('sub',current_setting('session_test.worker')),
    valid||jsonb_build_object('session_id',gen_random_uuid()),
    valid||jsonb_build_object('session_id',current_setting('session_test.other')),
    valid||jsonb_build_object('session_id',current_setting('session_test.limited')),
    valid||jsonb_build_object('session_id',current_setting('session_test.old'))
  ] loop
    perform set_config('request.jwt.claims',invalid::text,true);
    begin
      perform public.atempo_state();
      raise exception 'Una sesión inválida pudo leer la agenda.';
    exception when sqlstate 'PT401' then null; end;
    begin
      perform public.atempo_act(form);
      raise exception 'Una sesión inválida pudo crear un perfil.';
    exception when sqlstate 'PT401' then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims',valid::text,true);
  foreach invalid in array array[
    form||'{"verified":true}'::jsonb,form||'{"phone":900000001}'::jsonb,
    '{"type":"read","userId":"otro"}'::jsonb,'{"type":"fee","actorId":"otro","fee":30}'::jsonb,
    '{"type":"documentReview","id":"otro","decision":"rejected","reason":{"text":"inválido"}}'::jsonb,
    '{"type":"rate","id":"otra","rating":4,"comment":"<etiqueta>"}'::jsonb,
    '{"type":"rate","id":"otra","rating":4,"comment":"texto\u0007"}'::jsonb,
    '{"type":"cancel","id":["reserva"]}'::jsonb,'{"type":"payout","ids":[123]}'::jsonb,
    '{"type":"service","id":null,"name":"Ficticio","price":1,"active":true}'::jsonb
  ] loop
    begin
      perform public.atempo_act(invalid);
      raise exception 'Se aceptaron campos o tipos inesperados en %.',invalid->>'type';
    exception when sqlstate 'PT400' then null; end;
  end loop;
  if public.atempo_act(form)->>'id' is distinct from valid->>'sub'
     or public.atempo_state()->>'actorId' is distinct from valid->>'sub' then
    raise exception 'La sesión vigente no accedió a su propia ficha.';
  end if;
  result:=public.atempo_act(current_setting('session_test.book')::jsonb);
  if result#>>'{state,bookings,0,card}' is distinct from 'debit' then
    raise exception 'El cliente perdió el detalle del medio de pago.';
  end if;
  perform set_config('request.jwt.claims',(valid||jsonb_build_object(
    'session_id',current_setting('session_test.other'),'sub',current_setting('session_test.worker')))::text,true);
  select b into strict item from jsonb_array_elements(public.atempo_state()->'bookings') b
    where b->>'id'=result->>'id';
  if item->>'status' is distinct from 'pending' or item->>'clientId' is distinct from '' or item ? 'card' then
    raise exception 'Se expuso el cliente o el tipo de tarjeta a un prestador sin asignar.';
  end if;
  perform set_config('request.jwt.claims',(valid||jsonb_build_object(
    'session_id',current_setting('session_test.old')))::text,true);
  begin
    perform public.atempo_activity(null,7,'pilot','','all',null);
    raise exception 'La consulta de actividad omitió el vencimiento de sesión.';
  exception when sqlstate 'PT401' then null; end;
  begin
    perform public.atempo_as('admin');
    raise exception 'El selector de perfiles omitió el vencimiento de sesión.';
  exception when sqlstate 'PT401' then null; end;
end;
$contracts$;
reset role;

-- Retirar la sesión sin esperar el vencimiento del token.
delete from auth.sessions where id=(current_setting('session_test.valid')::jsonb->>'session_id')::uuid;
set local role authenticated;
do $revoked$
begin
  perform set_config('request.jwt.claims',current_setting('session_test.valid'),true);
  begin
    perform public.atempo_act('{"type":"read"}');
    raise exception 'Un token de una sesión ya cerrada pudo modificar los avisos.';
  exception when sqlstate 'PT401' then null; end;
end;
$revoked$;
reset role;
select 'Sengo QA · sesiones, permisos privados y validación de acciones correctos' as resultado;
rollback;
