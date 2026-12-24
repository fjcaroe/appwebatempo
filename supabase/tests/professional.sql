-- Ejecutar completo como propietario solo en QA, tras 002_professional.sql.
-- Cuatro cuentas ficticias, sin correo, pagos, llamadas externas ni avance de secuencias.
-- La última sentencia revierte todas las escrituras de esta prueba.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '20s';

do $fixtures$
declare
  k text;
  who uuid;
  svc text := gen_random_uuid()::text;
  place text := gen_random_uuid()::text;
  code text := 'TEST-' || gen_random_uuid()::text;
begin
  foreach k in array array['provider','client','other','admin'] loop
    who := gen_random_uuid();
    perform set_config('atempo_test.'||k,who::text,true);
    insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
      values(who,'authenticated','authenticated',who::text||'@example.test',now(),now(),now());
    insert into atempo_private.profiles(id,role,name,phone,birth,verified)
      values(who,case when k='other' then 'client' else k end,
        'Prueba '||k,'+56900000001','1980-01-01',k<>'provider');
  end loop;
  perform set_config('atempo_test.svc',svc,true);
  perform set_config('atempo_test.place',place,true);
  perform set_config('atempo_test.code',code,true);
  insert into atempo_private.services values(svc,'Servicio '||svc,1000,true);
  insert into atempo_private.areas values(place,'Comuna '||place,true);
  insert into atempo_private.bookings(id,"clientId","serviceId","areaId","date","time",price,commission,card,status)
    values(code,current_setting('atempo_test.client')::uuid,svc,place,
      (now() at time zone 'America/Santiago')::date+1,'10:00',1000,120,'debit','pending');
end;
$fixtures$;

set local role authenticated;
do $test$
declare
  provider text := current_setting('atempo_test.provider');
  client text := current_setting('atempo_test.client');
  other_client text := current_setting('atempo_test.other');
  admin text := current_setting('atempo_test.admin');
  code text := current_setting('atempo_test.code');
  svc text := current_setting('atempo_test.svc');
  place text := current_setting('atempo_test.place');
  f jsonb := jsonb_build_object(
    'title','Asistencia personal','bio','Acompaño a personas en sus trámites diarios.',
    'years',4,'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(place),
    'days',jsonb_build_array(1,3,5),'start','08:00','end','20:00','photo','');
  payload jsonb := jsonb_build_object('type','professional','profile',f);
  who text;
  bad jsonb;
  s jsonb;
  person jsonb;
begin
  if has_function_privilege('anon','atempo_private.save_professional(jsonb)','EXECUTE')
    or has_table_privilege(current_user,'atempo_private.profiles','SELECT, UPDATE')
    or has_column_privilege(current_user,'atempo_private.profiles','professional','SELECT, UPDATE') then
    raise exception 'Los roles del piloto tienen permisos directos indebidos.';
  end if;
  foreach who in array array[client,admin] loop
    perform set_config('request.jwt.claim.sub',who,true);
    begin
      perform public.atempo_act(payload);
      raise exception using errcode='P0099',message='Una cuenta ajena creó una ficha.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',provider,true);
  s := public.atempo_act(payload)->'state';
  if s#>'{users,0,professional}' is distinct from f or s#>>'{users,0,verified}' is distinct from 'false'
     or s->'bookings' is distinct from '[]'::jsonb then
    raise exception 'La ficha propia alteró la aprobación o la bandeja.';
  end if;
  for bad in select value from jsonb_array_elements(jsonb_build_array(
    '{"years":1.5}'::jsonb,'{"years":71}'::jsonb,'{"bio":"corta"}'::jsonb,'{"title":"<script>"}'::jsonb,
    '{"days":[1,1]}'::jsonb,'{"days":[0]}'::jsonb,'{"days":["1"]}'::jsonb,
    '{"start":"19:00","end":"19:00"}'::jsonb,'{"end":"21:00"}'::jsonb,
    '{"serviceIds":[]}'::jsonb,jsonb_build_object('serviceIds',jsonb_build_array(svc,svc)),
    '{"areaIds":["no-existe"]}'::jsonb,'{"verified":true}'::jsonb,'{"role":"admin"}'::jsonb,
    '{"photo":"https://example.test/avatar.jpg"}'::jsonb,
    '{"photo":"data:image/jpeg;base64,YWJj"}'::jsonb,
    '{"photo":"data:image/jpeg;base64,!!!!"}'::jsonb,
    jsonb_build_object('photo',repeat('x',80001))
  )) loop
    begin
      perform public.atempo_act(jsonb_build_object('type','professional','profile',f||bad));
      raise exception using errcode='P0099',message='Se aceptó una ficha inválida.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  begin
    perform public.atempo_act(payload||jsonb_build_object('actorId',other_client));
    raise exception using errcode='P0099',message='Se admitió un identificador de usuario ajeno.';
  exception when sqlstate 'P0001' then null; end;

  perform set_config('request.jwt.claim.sub',client,true);
  if jsonb_array_length(public.atempo_state()->'users') <> 1 then
    raise exception 'Una reserva pendiente mostró al prestador.';
  end if;
  perform set_config('request.jwt.claim.sub',admin,true);
  perform public.atempo_act(jsonb_build_object('type','verify','userId',provider));
  perform set_config('request.jwt.claim.sub',provider,true);
  perform public.atempo_act(jsonb_build_object('type','accept','id',code));
  f := f || '{"years":5}'::jsonb;
  perform public.atempo_act(jsonb_build_object('type','professional','profile',f));

  perform set_config('request.jwt.claim.sub',other_client,true);
  if jsonb_array_length(public.atempo_state()->'users') <> 1 then
    raise exception 'Un cliente ajeno vio la ficha.';
  end if;
  perform set_config('request.jwt.claim.sub',client,true);
  select j into person from jsonb_array_elements(public.atempo_state()->'users') j where j->>'id'=provider;
  if person->'professional' is distinct from f or person->>'phone' is distinct from '+56900000001'
     or person->>'email' is distinct from '' or person->>'birth' is distinct from '' then
    raise exception 'La ficha asignada no coincide o contiene datos privados.';
  end if;
  s := public.atempo_act(jsonb_build_object('type','cancel','id',code))->'state';
  select j into person from jsonb_array_elements(s->'users') j where j->>'id'=provider;
  if person is null or person ? 'professional' or person->>'phone' is distinct from '' then
    raise exception 'El cliente conservó acceso a la ficha o al teléfono tras cancelar.';
  end if;
end;
$test$;

reset role;
insert into atempo_private.bookings(id,"clientId","providerId","serviceId","areaId","date",
  "time",price,commission,card,status,"completedAt")
  values('TEST-'||gen_random_uuid()::text,current_setting('atempo_test.client')::uuid,
    current_setting('atempo_test.provider')::uuid,current_setting('atempo_test.svc'),
    current_setting('atempo_test.place'),(now() at time zone 'America/Santiago')::date-1,
    '10:00',1000,120,'debit','completed',now());
set local role authenticated;
do $history$
declare
  item jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('atempo_test.client'),true);
  select j into item from jsonb_array_elements(public.atempo_state()->'users') j
    where j->>'id'=current_setting('atempo_test.provider');
  if item#>>'{professional,years}' is distinct from '5' or item->>'phone' is distinct from '' then
    raise exception 'La reserva completada debe mostrar la ficha sin revelar el teléfono.';
  end if;
end;
$history$;

select 'Atempo QA · ficha, validación, asignación y privacidad correctas' as resultado;
rollback;
