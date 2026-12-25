-- Sengo QA · después de 005. Ejecutar el archivo completo como propietario.
-- Prueba las RPC con perfiles ficticios y revierte todos los registros.
-- La serie AT- puede avanzar un número. No contacta usuarios ni procesa dinero.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  person uuid;
  k text;
  svc text := gen_random_uuid()::text;
  zone text := gen_random_uuid()::text;
  other_svc text := gen_random_uuid()::text;
  other_zone text := gen_random_uuid()::text;
  existing text := 'QA-'||gen_random_uuid()::text;
  tomorrow date := (now() at time zone 'America/Santiago')::date+1;
  card jsonb;
begin
  perform set_config('sengo_test.svc',svc,true);
  perform set_config('sengo_test.zone',zone,true);
  perform set_config('sengo_test.other_svc',other_svc,true);
  perform set_config('sengo_test.other_zone',other_zone,true);
  perform set_config('sengo_test.existing',existing,true);
  insert into atempo_private.services(id,name,price,active)
    values(svc,'Test '||svc,15000,true),(other_svc,'Test '||other_svc,15000,true);
  insert into atempo_private.areas(id,name,active)
    values(zone,'Test '||zone,true),(other_zone,'Test '||other_zone,true);

  foreach k in array array['client','second','admin','first','relief','different','unchecked','blank','late'] loop
    person := gen_random_uuid();
    perform set_config('sengo_test.'||k,person::text,true);
    insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
      values(person,'authenticated','authenticated',person::text||'@example.test',now(),now(),now());
    card := null;
    if k not in ('client','second','admin','blank') then
      card := jsonb_build_object('title','Ficha QA','bio','Atención presencial de prueba.',
        'serviceIds',jsonb_build_array(case when k='different' then other_svc else svc end),
        'areaIds',jsonb_build_array(case when k='different' then other_zone else zone end),
        'days',jsonb_build_array(extract(isodow from tomorrow)::int),
        'start',case when k='late' then '14:00' else '10:00' end,
        'end',case when k='late' then '15:00' else '11:00' end,
        'years',3,'photo','');
    end if;
    insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
      values(person,case when k in ('client','second') then 'client' when k='admin' then 'admin' else 'provider' end,
        'Prueba '||k,'+56900000001','1980-01-01',k<>'unchecked',card);
  end loop;
  insert into atempo_private.bookings(id,"clientId","providerId","serviceId","areaId",
    "date","time",price,commission,card,status)
    values(existing,current_setting('sengo_test.second')::uuid,current_setting('sengo_test.relief')::uuid,
      svc,zone,tomorrow,'10:00',15000,1800,'credit','accepted');
end;
$fixtures$;

set local role authenticated;
do $contracts$
declare
  client_id text := current_setting('sengo_test.client');
  admin_id text := current_setting('sengo_test.admin');
  original text := current_setting('sengo_test.first');
  relief text := current_setting('sengo_test.relief');
  svc text := current_setting('sengo_test.svc');
  zone text := current_setting('sengo_test.zone');
  existing text := current_setting('sengo_test.existing');
  tomorrow date := (now() at time zone 'America/Santiago')::date+1;
  slot text := tomorrow::text||'T10:00';
  form jsonb := jsonb_build_object('type','book','serviceId',svc,'areaId',zone,
    'date',tomorrow,'time','10:00','price',15000,'card','credit');
  code text;
  who text;
  state_out jsonb;
  item jsonb;
  patch jsonb;
  accepting jsonb;
  cancelling jsonb;
  base_commission integer;
begin
  if has_table_privilege(current_user,'atempo_private.relinquished','SELECT,UPDATE,INSERT,DELETE')
      or has_function_privilege(current_user,
        'atempo_private.open_slots(timestamp,date,text,text,text,uuid,text)','EXECUTE') then
    raise exception 'Datos internos de disponibilidad expuestos.';
  end if;
  perform set_config('request.jwt.claim.sub',client_id,true);
  state_out := public.atempo_state();
  select j into item from jsonb_array_elements(state_out->'availability') j
    where j->>'serviceId'=svc and j->>'areaId'=zone;
  if item is null or not (item->'slots' ? slot) or item->'slots' ? (tomorrow::text||'T11:00')
      or item->'slots' ? ((tomorrow+1)::text||'T10:00')
      or (item - array['serviceId','areaId','slots'])<>'{}'::jsonb
      or state_out->'coverage' is distinct from '[]'::jsonb then
    raise exception 'El horario, la fecha o la privacidad del calendario no coinciden.';
  end if;
  for patch in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('serviceId',current_setting('sengo_test.other_svc')),
    jsonb_build_object('areaId',current_setting('sengo_test.other_zone')),
    jsonb_build_object('date',tomorrow+1),
    '{"time":"09:00"}'::jsonb,'{"time":"11:00"}'::jsonb
  )) loop
    begin
      perform public.atempo_act(form||patch);
      raise exception using errcode='P0099',message='Se admitió una solicitud sin cobertura.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  state_out := public.atempo_act(form);
  code := state_out->>'id';
  if code is null then raise exception 'No se creó la solicitud cubierta.'; end if;
  accepting := jsonb_build_object('type','accept','id',code);
  cancelling := jsonb_build_object('type','cancel','id',code);
  if exists(select 1 from jsonb_array_elements(state_out#>'{state,availability}') j
      where j->>'serviceId'=svc and j->'slots' ? slot) then
    raise exception 'El cliente pudo volver a elegir su mismo bloque.';
  end if;
  foreach who in array array[relief,current_setting('sengo_test.different'),
      current_setting('sengo_test.unchecked'),current_setting('sengo_test.blank'),current_setting('sengo_test.late')] loop
    perform set_config('request.jwt.claim.sub',who,true);
    if exists(select 1 from jsonb_array_elements(public.atempo_state()->'bookings') j where j->>'id'=code) then
      raise exception 'Un prestador no elegible vio la solicitud.';
    end if;
    begin
      perform public.atempo_act(accepting);
      raise exception using errcode='P0099',message='Un prestador no elegible aceptó la solicitud.';
    exception when sqlstate 'P0001' then null; end;
  end loop;

  perform set_config('request.jwt.claim.sub',admin_id,true);
  state_out := public.atempo_state();
  select j into item from jsonb_array_elements(state_out->'bookings') j where j->>'id'=code;
  if item->>'eligibleCount' is distinct from '1' or not exists(
    select 1 from jsonb_array_elements(state_out->'coverage') c where c->>'userId'=original
      and c->'serviceIds' ? svc and c->'areaIds' ? zone and c->>'start'='10:00'
  ) then raise exception 'El panel no contó la capacidad real.'; end if;
  begin
    perform public.atempo_act(jsonb_build_object('type','verify','userId',current_setting('sengo_test.unchecked')));
    raise exception using errcode='P0099',message='El alta directa eludió la revisión documental.';
  exception when sqlstate 'P0001' then null; end;

  perform set_config('request.jwt.claim.sub',original,true);
  select j into item from jsonb_array_elements(public.atempo_state()->'bookings') j where j->>'id'=code;
  if item->>'clientId' is distinct from '' or item ? 'eligibleCount' then
    raise exception 'La bandeja filtró datos del cliente o del panel.';
  end if;
  base_commission := (item->>'commission')::integer;
  state_out := public.atempo_act(accepting)->'state';
  if not exists(select 1 from jsonb_array_elements(state_out->'bookings') j
      where j->>'id'=code and j->>'status'='accepted' and j->>'providerId'=original) then
    raise exception 'No se asignó al único prestador disponible.';
  end if;
  state_out := public.atempo_act(cancelling)->'state';
  if exists(select 1 from jsonb_array_elements(state_out->'bookings') j where j->>'id'=code)
      or not exists(select 1 from jsonb_array_elements(state_out->'notices') j where j->>'bookingId'=code) then
    raise exception 'El prestador que renunció conservó acceso o perdió el aviso.';
  end if;
  begin
    perform public.atempo_act(accepting);
    raise exception using errcode='P0099',message='El mismo prestador retomó la solicitud.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',admin_id,true);
  select j into item from jsonb_array_elements(public.atempo_state()->'bookings') j where j->>'id'=code;
  if item->>'eligibleCount' is distinct from '0' then raise exception 'El conteo incluyó a quien renunció.'; end if;
  perform set_config('request.jwt.claim.sub',client_id,true);
  state_out := public.atempo_state();
  select j into item from jsonb_array_elements(state_out->'bookings') j where j->>'id'=code;
  if item->>'replacement' is distinct from 'true' or item->>'status' is distinct from 'pending'
      or item->>'providerId' is not null or item->>'cancelledBy' is not null or item->>'price' is distinct from '15000'
      or (item->>'commission')::integer is distinct from base_commission
      or not exists(select 1 from jsonb_array_elements(state_out->'notices') j
        where j->>'bookingId'=code and j->>'subject' like 'Buscando reemplazo%') then
    raise exception 'La solicitud de reemplazo perdió su estado, valores o aviso.';
  end if;

  perform set_config('request.jwt.claim.sub',current_setting('sengo_test.second'),true);
  perform public.atempo_act(jsonb_build_object('type','cancel','id',existing));
  perform set_config('request.jwt.claim.sub',relief,true);
  state_out := public.atempo_act(accepting)->'state';
  select j into item from jsonb_array_elements(state_out->'bookings') j where j->>'id'=code;
  if item->>'providerId' is distinct from relief or item->>'status' is distinct from 'accepted'
    or item->>'replacement' is distinct from 'false' then
    raise exception 'La nueva asignación no conservó la solicitud.';
  end if;
  perform set_config('request.jwt.claim.sub',client_id,true);
  state_out := public.atempo_act(cancelling)->'state';
  select j into item from jsonb_array_elements(state_out->'bookings') j where j->>'id'=code;
  if item->>'status' is distinct from 'cancelled' or item->>'cancelledBy' is distinct from client_id
    or not exists(select 1 from jsonb_array_elements(state_out->'availability') j
      where j->>'serviceId'=svc and j->>'areaId'=zone and j->'slots' ? slot) then
    raise exception 'Cancelar como cliente no devolvió el horario al calendario.';
  end if;
end;
$contracts$;

select 'Sengo QA · cobertura, privacidad, agenda, reemplazo y cancelación correctos' as resultado;
rollback;
