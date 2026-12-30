-- Sengo QA · tras 009. Ejecutar como propietario. Los contadores pueden avanzar.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  holder uuid:=gen_random_uuid();
  other_client uuid:=gen_random_uuid();
  customer uuid:=gen_random_uuid();
  svc text:=gen_random_uuid()::text;
  zone text:=gen_random_uuid()::text;
begin
  if has_function_privilege('anon','public.atempo_book_once(uuid,text,jsonb)','EXECUTE')
     or has_table_privilege('anon','atempo_private.booking_requests','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated','atempo_private.booking_requests','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Se expuso el registro de solicitudes.';
  end if;
  perform set_config('once_test.holder',holder::text,true);
  perform set_config('once_test.customer',customer::text,true);
  perform set_config('once_test.other',other_client::text,true);
  perform set_config('once_test.payload',jsonb_build_object('type','book','serviceId',svc,'areaId',zone,
    'date',(now() at time zone 'America/Santiago')::date+1,'time','10:00','price',15000,'card','credit')::text,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now()
      from unnest(array[holder,other_client]) u(id);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (holder,'provider','Prestador QA','+56900000001','1980-01-01',true,true,null),
    (customer,'client','Cliente QA','+56900000001','1980-01-01',true,false,holder),
    (gen_random_uuid(),'admin','Administración QA','+56900000001','1980-01-01',true,false,holder),
    (other_client,'client','Otro cliente','+56900000002','1980-01-01',true,false,null);
  update atempo_private.profiles set professional=jsonb_build_object(
    'title','Prueba','bio','Ficha para pruebas de confirmación.','years',0,'photo','',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','10:00','end','11:00') where id=holder;
end;
$fixtures$;

set local role authenticated;
do $retries$
declare
  token uuid:=gen_random_uuid();
  payload jsonb:=current_setting('once_test.payload')::jsonb;
  result jsonb;
  code text;
  stage text;
begin
  perform set_config('request.jwt.claim.sub',current_setting('once_test.holder'),true);
  perform public.atempo_track('pilot','client',gen_random_uuid(),
    '[{"kind":"interaction","page":"reservar","event":"paymentPending"},
      {"kind":"interaction","page":"reservar","event":"paymentRejected"},
      {"kind":"interaction","page":"reservar","event":"paymentRetry"}]'::jsonb);
  result:=public.atempo_book_once(token,'client',payload);
  code:=result->>'id';
  if code is null or result->>'replayed'='true' then raise exception 'Falló la primera confirmación.'; end if;
  perform set_config('once_test.code',code,true);
  foreach stage in array array['pending','accepted','cancelled'] loop
    if stage='accepted' then perform public.atempo_as('provider',jsonb_build_object('type','accept','id',code));
    elsif stage='cancelled' then perform public.atempo_as('client',jsonb_build_object('type','cancel','id',code));
    end if;
    result:=public.atempo_book_once(token,'client',payload);
    if result->>'id' is distinct from code or result->'replayed' is distinct from 'true'::jsonb
       or result#>>'{state,actorId}' is distinct from current_setting('once_test.customer')
       or result#>>'{state,bookings,0,status}' is distinct from stage
       or jsonb_array_length(result#>'{state,bookings}') is distinct from 1 then
      raise exception 'El reintento no devolvió la misma reserva en estado %.',stage;
    end if;
  end loop;
  begin
    perform public.atempo_book_once(token,null,payload);
    raise exception using errcode='P0099',message='El perfil de prestador pudo repetir la reserva.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_book_once(token,'client',payload||'{"price":16000}'::jsonb);
    raise exception using errcode='P0099',message='Se pudo reutilizar la solicitud con otro precio.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('once_test.other'),true);
  begin
    perform public.atempo_book_once(token,null,payload);
    raise exception using errcode='P0099',message='Otro cliente obtuvo la reserva.';
  exception when sqlstate 'P0001' then null; end;
  begin
    perform public.atempo_activity(null,7,'pilot',code,'all',null);
    raise exception 'Un cliente consultó la auditoría por código.';
  exception when sqlstate 'PT403' then null; end;
end;
$retries$;
reset role;

do $effects$
declare
  code text:=current_setting('once_test.code');
  holder uuid:=current_setting('once_test.holder')::uuid;
begin
  if (select count(*) from atempo_private.bookings where "clientId"=current_setting('once_test.customer')::uuid)<>1
     or (select count(*) from atempo_private.booking_requests where booking_id=code)<>1
     or (select count(*) from atempo_private.notices where "bookingId"=code)<>3
     or (select count(*) from atempo_private.activity_log where account_id=holder and kind='action')<>3
     or (select count(*) from atempo_private.activity_log where account_id=holder and kind='interaction'
         and event_name in ('paymentPending','paymentRejected','paymentRetry') and booking_ref is null)<>3 then
    raise exception 'El reintento duplicó reservas, avisos o acciones.';
  end if;
  -- Un evento de otra reserva comparte el prefijo del código buscado.
  insert into atempo_private.activity_log(source,visit,account_id,profile_id,actor_role,kind,event_name,booking_ref)
    values('pilot',gen_random_uuid(),holder,holder,'provider','action','accept',code||'9');
end;
$effects$;
set local role authenticated;
do $history$
declare
  code text:=current_setting('once_test.code');
  report jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('once_test.holder'),true);
  report:=public.atempo_activity('admin',7,'pilot',lower(code),'all',null);
  if report#>>'{summary,actions}' is distinct from '3'
     or (select array_agg(e->>'event' order by i) from jsonb_array_elements(report->'rows')
           with ordinality as events(e,i)) is distinct from array['cancel','accept','book']
     or exists(select 1 from jsonb_array_elements(report->'rows') e where e->>'reference' is distinct from code) then
    raise exception 'El historial por código exacto mezcló reservas o duplicó acciones.';
  end if;
end;
$history$;
reset role;
select 'Sengo QA · confirmación única e historial correctos' as resultado;
rollback;
