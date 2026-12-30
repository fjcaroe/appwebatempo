-- Sengo QA. Ejecutar completo como propietario después de 007.
-- Las filas ficticias se revierten. Los contadores de reserva y actividad pueden avanzar.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  principal uuid := gen_random_uuid();
  ordinary uuid := gen_random_uuid();
  qa_client uuid := gen_random_uuid();
  qa_admin uuid := gen_random_uuid();
  tag text := 'audit_'||left(replace(principal::text,'-',''),16);
  demo_id uuid := gen_random_uuid();
  svc text := gen_random_uuid()::text;
  zone text := gen_random_uuid()::text;
begin
  if has_table_privilege('anon','atempo_private.activity_log','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     or has_table_privilege('authenticated','atempo_private.activity_log','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     or has_function_privilege('anon','public.atempo_activity(text,integer,text,text,text,bigint)','EXECUTE')
     or has_function_privilege('anon','public.atempo_act(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.mutate(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.save_professional(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.review_flow(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','atempo_private.audit_actor(text)','EXECUTE') then
    raise exception 'La tabla o una función interna de auditoría está expuesta.';
  end if;
  perform set_config('sengo_test.owner',principal::text,true);
  perform set_config('sengo_test.ordinary',ordinary::text,true);
  perform set_config('sengo_test.qa_client',qa_client::text,true);
  perform set_config('sengo_test.qa_admin',qa_admin::text,true);
  perform set_config('sengo_test.tag',tag,true);
  perform set_config('sengo_test.demo',demo_id::text,true);
  perform set_config('sengo_test.svc',svc,true);
  perform set_config('sengo_test.zone',zone,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now()
      from unnest(array[principal,ordinary]) t(id);
  insert into atempo_private.web_accounts(account_id,handle,recovery_hash)
    values(principal,tag,repeat('a',64));
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (principal,'provider','Prestador QA','+56900000001','1980-01-01',true,true,null),
    (ordinary,'client','Otro QA','+56900000002','1980-01-01',true,false,null),
    (qa_client,'client','Cliente QA','+56900000001','1980-01-01',true,false,principal),
    (qa_admin,'admin','Administrador QA','+56900000001','1980-01-01',true,false,principal);
  update atempo_private.profiles set professional=jsonb_build_object(
    'title','Ficticio','bio','Ficha inventada para probar la auditoría.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','10:00','end','11:00','years',0,'photo','')
    where id=principal;
end;
$fixtures$;

set local role anon;
do $anonymous$
declare
  v uuid := current_setting('sengo_test.demo')::uuid;
  view_event jsonb := '{"kind":"view","event":"view","page":"reservar"}';
  invalid jsonb;
begin
  perform public.atempo_track('demo','client',v,jsonb_build_array(view_event,
    '{"kind":"interaction","event":"checkout","page":"reservar"}'::jsonb,
    '{"kind":"action","event":"book","page":"reservar"}'::jsonb));
  begin
    perform public.atempo_track('pilot','client',v,jsonb_build_array(view_event));
    raise exception 'Una visita anónima pudo escribir en el piloto.';
  exception when sqlstate 'PT401' or sqlstate 'PT403' then null; end;
  for invalid in select value from jsonb_array_elements('[
    {"kind":"view","event":"view","page":"actividad"},
    {"kind":"view","event":"view","page":"reservar","account_id":"otra"},
    {"kind":"interaction","event":"texto libre","page":"reservar"},
    {"kind":"view","event":"view","page":"reservar","password":"ficticia"}
  ]'::jsonb) loop
    begin
      perform public.atempo_track('demo','client',v,jsonb_build_array(view_event,invalid));
      raise exception 'Se admitió un lote inválido.';
    exception when sqlstate 'PT400' then null; end;
  end loop;
end;
$anonymous$;

reset role;
set local role authenticated;
do $contracts$
declare
  principal text := current_setting('sengo_test.owner');
  tag text := current_setting('sengo_test.tag');
  v uuid := current_setting('sengo_test.demo')::uuid;
  vcode text := left(replace(v::text,'-',''),12);
  query_result jsonb;
  code text;
  cancel_event jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.ordinary'),true);
  begin
    perform public.atempo_activity('admin',1,'all',tag,'all',null);
    raise exception 'Un cliente leyó el panel como administrador.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_track('pilot','admin',v,'[{"kind":"view","event":"view","page":"resumen"}]');
    raise exception 'Un cliente pudo suplantar al administrador.';
  exception when sqlstate 'PT403' then null; end;
  perform set_config('request.jwt.claim.sub',principal,true);
  begin
    perform public.atempo_activity(null,1,'all',tag,'all',null);
    raise exception 'El prestador accedió al panel sin seleccionar Administración.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_track('demo','client',v,'[{"kind":"view","event":"view","page":"reservar"}]');
    raise exception 'Se aceptó una señal anónima con credenciales.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_track('pilot','client',v,'[{"kind":"action","event":"book","page":"reservar"}]');
    raise exception 'El navegador pudo falsificar una acción del piloto.';
  exception when sqlstate 'PT400' then null; end;
  perform public.atempo_track('pilot','admin',v,'[{"kind":"view","event":"view","page":"actividad"}]');
  perform public.atempo_track('pilot','client',v,'[{"kind":"interaction","event":"checkout","page":"reservar"}]');
  code := public.atempo_as('client',jsonb_build_object('type','book','date',
    (now() at time zone 'America/Santiago')::date+1,'time','10:00','price',15000,'card','credit',
    'serviceId',current_setting('sengo_test.svc'),'areaId',current_setting('sengo_test.zone')))->>'id';
  if code is null then raise exception 'No se generó la reserva de prueba.'; end if;
  cancel_event := jsonb_build_object('type','cancel','id',code);
  perform public.atempo_act(jsonb_build_object('type','accept','id',code));
  perform public.atempo_as('provider',cancel_event);
  perform public.atempo_as('client',cancel_event);
  begin
    perform public.atempo_as('client',cancel_event);
    raise exception using errcode='P0099',message='Se aceptó una cancelación duplicada.';
  exception when sqlstate 'P0001' then null; end;

  query_result := public.atempo_activity('admin',1,'demo',vcode,'all',null);
  if query_result->'summary' is distinct from '{"visits":1,"demoVisits":1,"accounts":0,"actions":1}'::jsonb
     or jsonb_array_length(query_result->'rows') is distinct from 3
     or exists (select 1 from jsonb_array_elements(query_result->'rows') r
       where r->>'visit' is distinct from vcode or r->>'source' is distinct from 'demo'
          or r->>'alias' is not null or r->>'reference' is not null) then
    raise exception 'Visita anónima incorrecta o lote parcial.';
  end if;
  query_result := public.atempo_activity('admin',7,'pilot',upper(tag),'all',null);
  if query_result->'summary' is distinct from '{"visits":1,"demoVisits":0,"accounts":1,"actions":4}'::jsonb
     or jsonb_array_length(query_result->'rows') is distinct from 6
     or exists (select 1 from jsonb_array_elements(query_result->'rows') r
       where r->>'alias' is distinct from tag or r->>'visit'=vcode or r->>'source' is distinct from 'pilot'
         or (r - array['id','at','source','alias','visit','role','kind','event','page','reference']) <> '{}'::jsonb)
     or strpos(query_result::text,principal)>0 or strpos(query_result::text,'+56900000001')>0 then
    raise exception 'Cuenta, anonimización o acciones confirmadas incorrectas.';
  end if;
  query_result := public.atempo_activity('admin',30,'pilot',tag,'action',null);
  if (select array_agg(x->>'event' order by i) from jsonb_array_elements(query_result->'rows')
        with ordinality as rows_out(x,i)) is distinct from array['cancel','replace','accept','book']
     or exists(select 1 from jsonb_array_elements(query_result->'rows') r where r->>'reference' is distinct from code) then
    raise exception 'No coincide el historial de la reserva o el filtro por tipo.';
  end if;
  query_result := public.atempo_activity('admin',90,'pilot',tag,'action',(query_result#>>'{rows,1,id}')::bigint);
  if jsonb_array_length(query_result->'rows') is distinct from 2
     or query_result#>>'{rows,0,event}' is distinct from 'accept'
     or query_result#>>'{summary,actions}' is distinct from '4' then
    raise exception 'El cursor repite filas o altera el total filtrado.';
  end if;
  if public.atempo_activity('admin',1,'demo',tag,'all',null)->'rows' is distinct from '[]'::jsonb then
    raise exception 'Se mezclaron los orígenes del panel.';
  end if;
  begin
    perform public.atempo_activity('admin',365,'all',tag,'all',null);
    raise exception 'Se aceptó un período inválido.';
  exception when sqlstate 'PT400' then null; end;
end;
$contracts$;

reset role;
do $isolation$
declare
  principal uuid := current_setting('sengo_test.owner')::uuid;
begin
  if exists (select 1 from atempo_private.activity_log l where l.account_id=principal
       and l.profile_id is distinct from case l.actor_role
         when 'client' then current_setting('sengo_test.qa_client')::uuid
         when 'admin' then current_setting('sengo_test.qa_admin')::uuid
         else principal end)
     or exists (select 1 from atempo_private.activity_log l where l.visit=current_setting('sengo_test.demo')::uuid
       and (l.account_id is not null or l.profile_id is not null)) then
    raise exception 'La actividad se vinculó a un perfil o titular incorrecto.';
  end if;
  update atempo_private.profiles set qa_switch=false where id=principal;
end;
$isolation$;
set local role authenticated;
do $revoked$
begin
  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.owner'),true);
  begin
    perform public.atempo_activity('admin',1,'all',current_setting('sengo_test.tag'),'all',null);
    raise exception 'La revocación del selector no retiró el acceso al panel.';
  exception when sqlstate 'PT403' then null; end;
end;
$revoked$;
reset role;
select 'Sengo QA · auditoría correcta' as resultado;
rollback;
