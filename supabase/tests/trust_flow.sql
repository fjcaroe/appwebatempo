-- P04 · Cuatro titulares ficticios en una base aislada tras 017.
-- Solo el reloj de la reserva se adelanta para probar la finalización.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
set local sengo_tests.explicit_sessions='on';

do $fixtures$
declare
  actor text;
  person uuid;
  sid uuid;
  svc text:=gen_random_uuid()::text;
  zone text:=gen_random_uuid()::text;
begin
  foreach actor in array array['worker','customer','outsider','admin'] loop
    person:=gen_random_uuid();
    sid:=gen_random_uuid();
    insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
      values(person,'authenticated','authenticated',person::text||'@example.test',now(),now(),now());
    insert into auth.sessions(id,user_id,created_at) values(sid,person,now());
    perform set_config('trust_test.'||actor,jsonb_build_object('sub',person,'role','authenticated',
      'session_id',sid,'exp',floor(extract(epoch from now()))+600)::text,true);
    if actor in ('outsider','admin') then
      insert into atempo_private.profiles(id,role,name,phone,birth,verified)
        values(person,case when actor='admin' then 'admin' else 'client' end,
          'Prueba '||actor,'+56900000003','1980-01-01',true);
    end if;
  end loop;
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  perform set_config('trust_test.booking',jsonb_build_object('type','book','serviceId',svc,'areaId',zone,
    'date',(now() at time zone 'America/Santiago')::date+8,'time','09:00','price',15000,'card','credit')::text,true);
end;
$fixtures$;

-- Evitar que un error de sesión o de formato dé por aprobada una denegación.
create function pg_temp.expect_denial(action jsonb,reason text) returns void
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  perform public.atempo_act(action);
  raise exception using errcode='P0099',message='Se permitió la operación '||(action->>'type');
exception when sqlstate 'P0001' then
  if strpos(sqlerrm,reason)=0 then raise; end if;
end;
$$;

set local role authenticated;
do $identity$
declare
  adult date:=((now() at time zone 'America/Santiago')::date-interval '18 years')::date;
  registration jsonb:=jsonb_build_object('type','register','name','Prestador QA','role','provider',
    'birth',adult,'phone','900000001');
  booking jsonb:=current_setting('trust_test.booking')::jsonb;
  -- JPEG de un píxel con un comentario ficticio.
  jpg bytea:=decode('ffd8ffe000104a46494600010100000100010000'||'fffe0082'||repeat('41',128)||
    'ffdb004300'||repeat('01',64)||'ffc0000b080001000101011100'||
    'ffc400260001'||repeat('00',16)||'1001'||repeat('00',16)||'ffda0008010100003f003fffd9','hex');
  image text:='data:image/jpeg;base64,'||translate(encode(jpg,'base64'),E'\r\n','');
  upload jsonb:=jsonb_build_object('type','document','sample',true,'image',image);
  reason text:='Envía otra muestra con el texto legible.';
  doc text;
  replacement text;
  decision jsonb;
  state_out jsonb;
begin
  perform set_config('request.jwt.claims',current_setting('trust_test.worker'),true);
  perform pg_temp.expect_denial(registration||jsonb_build_object('birth',adult+1),'al menos 18 años');
  if public.atempo_state()->>'actorId' is not null then raise exception 'El alta de menor dejó una ficha.'; end if;
  state_out:=public.atempo_act(registration)->'state';
  if state_out->>'actorId' is distinct from auth.uid()::text
    or state_out#>>'{users,0,verified}' is distinct from 'false' then
    raise exception 'El prestador de 18 años debe quedar pendiente de verificación.';
  end if;
  perform public.atempo_act(jsonb_build_object('type','professional','profile',jsonb_build_object(
    'title','Atención QA','bio','Ficha ficticia del prestador de prueba.','photo','','years',0,
    'serviceIds',jsonb_build_array(booking->>'serviceId'),'areaIds',jsonb_build_array(booking->>'areaId'),
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','11:00')));
  doc:=public.atempo_act(upload)#>>'{state,documents,0,id}';
  decision:=jsonb_build_object('type','documentReview','id',doc,'decision','rejected');
  perform pg_temp.expect_denial(decision,'Operación no autorizada');

  perform set_config('request.jwt.claims',current_setting('trust_test.customer'),true);
  perform public.atempo_act(registration||'{"name":"Cliente QA","role":"client","phone":"900000002"}'::jsonb);
  perform pg_temp.expect_denial(booking,'Ya no hay prestadores disponibles');
  perform pg_temp.expect_denial(jsonb_build_object('type','documentView','id',doc),'Operación no autorizada');

  perform set_config('request.jwt.claims',current_setting('trust_test.admin'),true);
  perform pg_temp.expect_denial(decision,'Vuelve a abrir el documento');
  if public.atempo_act(jsonb_build_object('type','documentView','id',doc))->>'image' is distinct from image then
    raise exception 'Administración no pudo revisar la muestra pendiente.';
  end if;
  perform pg_temp.expect_denial(decision,'Indica el motivo');
  perform public.atempo_act(decision||jsonb_build_object('reason',reason));
  perform set_config('request.jwt.claims',current_setting('trust_test.worker'),true);
  state_out:=public.atempo_state();
  if state_out#>>'{users,0,verified}' is distinct from 'false'
    or state_out#>>'{documents,0,status}' is distinct from 'rejected'
    or state_out#>>'{documents,0,reason}' is distinct from reason
    or state_out#>>'{documents,0,reviewerId}' is not null then
    raise exception 'El rechazo debe informar el motivo sin identificar al revisor ni habilitar al prestador.';
  end if;
  replacement:=public.atempo_act(upload)#>>'{state,documents,0,id}';
  if replacement is null or replacement=doc then raise exception 'El reenvío debe crear otra revisión.'; end if;
  perform set_config('request.jwt.claims',current_setting('trust_test.admin'),true);
  decision:=jsonb_build_object('type','documentReview','id',replacement,'decision','approved');
  perform pg_temp.expect_denial(decision,'Vuelve a abrir el documento');
  perform public.atempo_act(jsonb_build_object('type','documentView','id',replacement));
  perform public.atempo_act(decision);
  perform set_config('request.jwt.claims',current_setting('trust_test.worker'),true);
  if public.atempo_state()#>>'{users,0,verified}' is distinct from 'true' then
    raise exception 'La aprobación del reenvío no habilitó al prestador.';
  end if;
end;
$identity$;

do $assignment$
declare
  booking jsonb:=current_setting('trust_test.booking')::jsonb;
  customer text:=current_setting('trust_test.customer')::jsonb->>'sub';
  worker text:=current_setting('trust_test.worker')::jsonb->>'sub';
  code text;
  cancelled text;
  rating jsonb;
  state_out jsonb;
begin
  perform set_config('request.jwt.claims',current_setting('trust_test.customer'),true);
  code:=public.atempo_act(booking)->>'id';
  perform set_config('trust_test.code',code,true);
  rating:=jsonb_build_object('type','rate','id',code,'rating',5,'comment','Buen servicio de prueba.');
  perform set_config('trust_test.rating',rating::text,true);
  perform pg_temp.expect_denial(rating,'no admite otra evaluación');
  cancelled:=public.atempo_act(booking||'{"time":"10:00"}'::jsonb)->>'id';
  perform public.atempo_act(jsonb_build_object('type','cancel','id',cancelled));
  perform pg_temp.expect_denial(rating||jsonb_build_object('id',cancelled),'no admite otra evaluación');

  perform set_config('request.jwt.claims',current_setting('trust_test.worker'),true);
  state_out:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(state_out->'bookings') b
      where b->>'id'=code and b->>'clientId'='' and b->>'status'='pending')
    or exists(select 1 from jsonb_array_elements(state_out->'users') u where u->>'id'=customer) then
    raise exception 'La solicitud pendiente debe aparecer sin identificar al cliente.';
  end if;
  state_out:=public.atempo_act(jsonb_build_object('type','accept','id',code))->'state';
  if not exists(select 1 from jsonb_array_elements(state_out->'users') u
      where u->>'id'=customer and u->>'phone'='+56900000002') then
    raise exception 'El prestador asignado no puede contactar al cliente.';
  end if;
  perform pg_temp.expect_denial(jsonb_build_object('type','complete','id',code),'al terminar el bloque');
  perform set_config('request.jwt.claims',current_setting('trust_test.customer'),true);
  state_out:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(state_out->'users') u
      where u->>'id'=worker and u->>'phone'='+56900000001' and u ? 'professional')
    or state_out->'documents' is distinct from '[]'::jsonb then
    raise exception 'El cliente asignado debe ver el teléfono y la ficha, sin documentos.';
  end if;
  perform pg_temp.expect_denial(rating,'no admite otra evaluación');
  perform set_config('request.jwt.claims',current_setting('trust_test.outsider'),true);
  state_out:=public.atempo_state();
  if exists(select 1 from jsonb_array_elements(state_out->'users') u where u->>'id' in (worker,customer))
    or exists(select 1 from jsonb_array_elements(state_out->'bookings') b where b->>'id'=code) then
    raise exception 'Un tercero vio la reserva o los contactos.';
  end if;
end;
$assignment$;
reset role;

-- Desplazar únicamente el bloque ficticio para que ya haya transcurrido.
update atempo_private.bookings set "date"=(now() at time zone 'America/Santiago')::date-1
  where id=current_setting('trust_test.code') and status='accepted';
set local role authenticated;
do $completion$
declare
  rating jsonb:=current_setting('trust_test.rating')::jsonb;
  finish jsonb:=jsonb_build_object('type','complete','id',rating->>'id');
  state_out jsonb;
  review jsonb;
begin
  perform set_config('request.jwt.claims',current_setting('trust_test.customer'),true);
  perform pg_temp.expect_denial(finish,'Solo el prestador asignado');
  perform pg_temp.expect_denial(rating,'no admite otra evaluación');
  perform set_config('request.jwt.claims',current_setting('trust_test.worker'),true);
  state_out:=public.atempo_act(finish)->'state';
  if exists(select 1 from jsonb_array_elements(state_out->'users') u
      where u->>'role'='client' and coalesce(u->>'phone','')<>'') then
    raise exception 'El prestador conservó el teléfono al finalizar.';
  end if;
  perform pg_temp.expect_denial(rating,'no admite otra evaluación');
  perform set_config('request.jwt.claims',current_setting('trust_test.outsider'),true);
  perform pg_temp.expect_denial(rating,'La reserva ya no está disponible');
  perform set_config('request.jwt.claims',current_setting('trust_test.customer'),true);
  state_out:=public.atempo_act(rating)->'state';
  perform pg_temp.expect_denial(rating||'{"rating":1}'::jsonb,'no admite otra evaluación');
  if not exists(select 1 from jsonb_array_elements(state_out->'users') u
      where u->>'role'='provider' and u->>'phone'='' and u ? 'professional') then
    raise exception 'La ficha del servicio completado debe conservarse sin teléfono.';
  end if;
  select r into strict review from jsonb_array_elements(state_out->'reviews') r
    where r->>'providerId'=current_setting('trust_test.worker')::jsonb->>'sub';
  if review->>'rating' is distinct from '5' or review->>'comment' is distinct from rating->>'comment'
    or review->>'id'=rating->>'id' or review-array['id','providerId','rating','comment','completedAt']<>'{}'::jsonb then
    raise exception 'La calificación perdió datos o identifica al cliente o la reserva.';
  end if;
end;
$completion$;
reset role;

do $effects$
declare
  worker uuid:=(current_setting('trust_test.worker')::jsonb->>'sub')::uuid;
  customer uuid:=(current_setting('trust_test.customer')::jsonb->>'sub')::uuid;
  code text:=current_setting('trust_test.code');
begin
  if (select count(*) from atempo_private.documents where owner=worker and status='rejected'
      and reason<>'' and image is null)<>1
    or (select count(*) from atempo_private.documents where owner=worker and status='approved' and image is null)<>1
    or not exists(select 1 from atempo_private.bookings where id=code and status='completed' and rating=5)
    or (select count(*) from atempo_private.activity_log where account_id=customer and event_name='rate'
      and booking_ref=code)<>1 then
    raise exception 'Revisa la eliminación de muestras o la calificación única del servicio realizado.';
  end if;
end;
$effects$;
select 'Sengo · mayoría de edad, revisión, reenvío, contactos y calificación correctos' as resultado;
rollback;
