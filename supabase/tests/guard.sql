-- Sengo QA · después de 010. Como propietario, solo filas ficticias.
-- Los contadores de reserva y actividad pueden avanzar durante la prueba.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  holder uuid:=gen_random_uuid();
  second_account uuid:=gen_random_uuid();
  svc text:=gen_random_uuid()::text;
  zone text:=gen_random_uuid()::text;
  api_role name;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(api_role,'atempo_private.request_windows','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or has_function_privilege(api_role,'atempo_private.guard_request(text)','EXECUTE') then
      raise exception 'Una ventana de control está expuesta.';
    end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid='atempo_private.request_windows'::regclass)
     or has_function_privilege('authenticated','atempo_private.mutate(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.snapshot()','EXECUTE') then
    raise exception 'Revisa el aislamiento de las funciones y tablas privadas.';
  end if;
  perform set_config('guard_test.holder',holder::text,true);
  perform set_config('guard_test.other',second_account::text,true);
  perform set_config('guard_test.request',gen_random_uuid()::text,true);
  perform set_config('guard_test.payload',jsonb_build_object('type','book','serviceId',svc,'areaId',zone,
    'date',(now() at time zone 'America/Santiago')::date+1,'time','10:00','price',15000,'card','credit')::text,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now()
      from unnest(array[holder,second_account]) u(id);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (holder,'provider','Prestador QA','+56900000001','1980-01-01',true,true,null),
    (gen_random_uuid(),'client','Cliente QA','+56900000001','1980-01-01',true,false,holder),
    (gen_random_uuid(),'admin','Administración QA','+56900000001','1980-01-01',true,false,holder),
    (second_account,'admin','Otro titular','+56900000002','1980-01-01',true,false,null);
  update atempo_private.profiles set professional=jsonb_build_object(
    'title','Prueba','bio','Ficha de prueba para los límites de uso.','years',0,'photo','',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','10:00','end','11:00') where id=holder;
end;
$fixtures$;

set local role authenticated;
do $once$
declare
  token uuid:=current_setting('guard_test.request')::uuid;
  payload jsonb:=current_setting('guard_test.payload')::jsonb;
  original jsonb;
  repeated jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('guard_test.holder'),true);
  original:=public.atempo_book_once(token,'client',payload);
  repeated:=public.atempo_book_once(token,'client',payload);
  if repeated->'replayed' is distinct from 'true'::jsonb or repeated->>'id' is distinct from original->>'id' then
    raise exception 'El reintento no devolvió la reserva original.';
  end if;
  perform public.atempo_activity('admin',1,'pilot',original->>'id','all',null);
end;
$once$;
reset role;

do $prefill$
declare
  holder uuid:=current_setting('guard_test.holder')::uuid;
begin
  if (select count(*) from atempo_private.request_windows where account_id=holder and cardinality(hits)=1)<>3 then
    raise exception 'La reserva, la lectura de reintento y la consulta de auditoría deben contar una vez cada una.';
  end if;
  -- Un cupo libre en cada ventana, sin hacer cientos de consultas ni esperar.
  update atempo_private.request_windows set hits=array_prepend(clock_timestamp()-interval '2 minutes',
    array_fill(clock_timestamp(),array[case bucket when 'action' then 29 when 'activity' then 59 else 179 end]))
    where account_id=holder;
end;
$prefill$;

set local role authenticated;
do $boundaries$
declare
  token uuid:=current_setting('guard_test.request')::uuid;
  payload jsonb:=current_setting('guard_test.payload')::jsonb;
  holder text:=current_setting('guard_test.holder');
begin
  perform set_config('request.jwt.claim.sub',holder,true);
  perform public.atempo_as('client','{"type":"read"}');
  perform public.atempo_state();
  perform public.atempo_activity('admin',1,'pilot','guard_test','action',null);
  for n in 1..6 loop
    begin
      case n
        when 1 then perform public.atempo_act('{"type":"read"}');
        when 2 then perform public.atempo_as('admin','{"type":"read"}');
        when 3 then perform public.atempo_book_once(gen_random_uuid(),'client',payload);
        when 4 then perform public.atempo_as('provider');
        when 5 then perform public.atempo_book_once(token,'client',payload);
        when 6 then perform public.atempo_activity('admin',1,'all','','all',null);
      end case;
      raise exception 'Se omitió el control de la ruta %.',n;
    exception when sqlstate 'PT429' then
      if strpos(sqlerrm,holder)>0 or strpos(sqlerrm,token::text)>0 then
        raise exception 'El aviso de límite contiene identificadores.';
      end if;
    end;
  end loop;
  begin
    perform public.atempo_activity('client',1,'all','','all',null);
    raise exception 'El cliente obtuvo acceso al registro.';
  exception when sqlstate 'PT403' then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('guard_test.other'),true);
  perform public.atempo_act('{"type":"read"}');
  perform public.atempo_state();
  perform public.atempo_activity(null,1,'pilot','guard_test','action',null);
end;
$boundaries$;
reset role;

do $expire$
declare
  holder uuid:=current_setting('guard_test.holder')::uuid;
begin
  if exists (select 1 from atempo_private.request_windows where account_id=holder
     and cardinality(hits)<>case bucket when 'action' then 30 when 'activity' then 60 else 180 end)
     or (select count(*) from atempo_private.activity_log where account_id=holder)<>2 then
    raise exception 'Se consumieron cupos o se generaron eventos duplicados.';
  end if;
  update atempo_private.request_windows set hits=array[clock_timestamp()-interval '61 seconds']
    where account_id=holder and bucket='action';
end;
$expire$;
set local role authenticated;
do $resume$
begin
  perform set_config('request.jwt.claim.sub',current_setting('guard_test.holder'),true);
  perform public.atempo_act('{"type":"read"}');
end;
$resume$;
reset role;
select 'Sengo QA · límites compartidos correctos' as resultado;
rollback;
