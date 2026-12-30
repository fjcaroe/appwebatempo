-- Después de 013. Ejecutar como propietario. Solo avanzan las secuencias.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  worker uuid:=gen_random_uuid();
  zone text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
  api_role name;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(api_role,'atempo_private.enforce_booking_rules()','EXECUTE')
      or has_table_privilege(api_role,'atempo_private.settings','INSERT,UPDATE,DELETE') then
      raise exception 'Se expusieron las reglas de reserva.';
    end if;
  end loop;
  perform set_config('rules_test.worker',worker::text,true);
  perform set_config('rules_test.zone',zone,true);
  perform set_config('rules_test.svc',svc,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    values(worker,'authenticated','authenticated',worker::text||'@example.test',now(),now(),now());
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (worker,'provider','Prestador QA','+56985201453','1980-01-01',true,true,null),
    (gen_random_uuid(),'client','Cliente QA','+56985201452','1980-01-01',true,false,worker),
    (gen_random_uuid(),'admin','Administración QA','+56985201451','1980-01-01',true,false,worker);
  update atempo_private.profiles set professional=jsonb_build_object('title','Prueba','bio','Prueba de anticipación.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),'years',1,'photo','',
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','12:00') where id=worker;
end;
$fixtures$;

set local role anon;
do $demo$
begin
  perform public.atempo_track('demo','admin',gen_random_uuid(),
    '[{"kind":"action","event":"bookingRules","page":"configuracion"},
      {"kind":"action","event":"weeklySettings","page":"configuracion"}]');
end;
$demo$;
reset role;

set local role authenticated;
do $rules$
declare
  zone text:=current_setting('rules_test.zone');
  svc text:=current_setting('rules_test.svc');
  stamp timestamp:=date_trunc('minute',now() at time zone 'America/Santiago');
  tomorrow date:=stamp::date+1;
  visit_at timestamp:=tomorrow+time '09:00';
  half_minutes int:=(extract(epoch from (visit_at-stamp))/60)::int/2;
  strict_policy jsonb:='{"type":"bookingRules","lead":10080,"client":120,"provider":240}';
  short_policy jsonb:='{"type":"bookingRules","lead":0,"client":0,"provider":10080}';
  request jsonb:=jsonb_build_object('type','book','areaId',zone,'serviceId',svc,'price',15000,
    'date',tomorrow,'time','09:00','card','debit');
  invalid jsonb;
  listing text;
  demand jsonb;
  bid text;
  decision jsonb;
  code text;
  state_out jsonb;
  legacy text;
begin
  perform set_config('request.jwt.claim.sub',current_setting('rules_test.worker'),true);
  begin
    perform public.atempo_as('client',short_policy);
    raise exception using errcode='P0099',message='El cliente cambió las reglas.';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%no tiene permiso%' then raise; end if;
  end;
  foreach invalid in array array[short_policy-'provider',short_policy||'{"lead":10081}'::jsonb,
    short_policy||'{"client":-1}'::jsonb,short_policy||'{"provider":"10"}'::jsonb,
    short_policy||'{"lead":1.2}'::jsonb,short_policy||'{"fee":20}'::jsonb] loop
    begin
      perform public.atempo_as('admin',invalid);
      raise exception using errcode='P0099',message='Se admitió una regla inválida.';
    exception when sqlstate 'P0001' then
      if sqlerrm not like '%plazos%' then raise; end if;
    end;
  end loop;
  perform public.atempo_as('admin','{"type":"boardPrice","price":10000}');
  listing:=public.atempo_as('provider',jsonb_build_object('type','boardPost','title','Paseo de mascota QA',
    'description','Una hora de paseo.','areaId',zone))->>'id';
  demand:=jsonb_build_object('type','boardOffer','amount',15000,'date',tomorrow,'time','10:00','postId',listing);
  state_out:=public.atempo_as('admin',strict_policy)->'state';
  if state_out->'rules' is distinct from (strict_policy-'type') then raise exception 'Reglas no guardadas.'; end if;
  state_out:=public.atempo_as('client');
  if exists(select 1 from jsonb_array_elements(state_out->'availability') item
      where item->>'serviceId'=svc and item->'slots' ? (tomorrow::text||'T09:00'))
    or exists(select 1 from jsonb_array_elements(state_out#>'{board,posts}') item
      where item->>'id'=listing and item->'slots' ? (tomorrow::text||'T10:00')) then
    raise exception 'Se publicaron horas sin la anticipación mínima.';
  end if;
  foreach invalid in array array[request,demand] loop
    begin
      perform public.atempo_as('client',invalid);
      raise exception using errcode='P0099',message='Se omitió la anticipación mínima.';
    exception when sqlstate 'P0001' then
      if sqlerrm not like '%anticipación%' then raise; end if;
    end;
  end loop;

  perform public.atempo_as('admin',short_policy);
  bid:=public.atempo_as('client',demand)->>'id';
  decision:=jsonb_build_object('type','boardDecide','id',bid,'accept',true);
  code:=public.atempo_book_once(gen_random_uuid(),'client',request)->>'id';
  perform set_config('rules_test.code',code,true);
  legacy:=public.atempo_as('client',request||'{"time":"11:00"}'::jsonb)->>'id';
  perform set_config('rules_test.legacy',legacy,true);
  perform public.atempo_as('admin',strict_policy);
  begin
    perform public.atempo_as('provider',decision);
    raise exception using errcode='P0099',message='Se aceptó una oferta fuera de plazo.';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%anticipación%' then raise; end if;
  end;
  -- La reserva ya existe. Otro mínimo no puede impedir su asignación.
  state_out:=public.atempo_as('provider',jsonb_build_object('type','accept','id',code))->'state';
  if not exists(select 1 from jsonb_array_elements(state_out->'bookings') item
      where item->>'id'=code and item->>'status'='accepted' and item->>'clientUntil'=tomorrow::text||'T09:00'
        and item->>'providerUntil'=to_char(visit_at-make_interval(mins=>half_minutes),'YYYY-MM-DD"T"HH24:MI')) then
    raise exception 'Los plazos no quedaron fijados al reservar.';
  end if;
  perform public.atempo_as('admin',short_policy);
  perform public.atempo_as('provider',decision);
  perform public.atempo_as('admin',strict_policy);
  begin
    perform public.atempo_as('client',jsonb_build_object('type','boardBook','id',bid,'amount',15000,'card','debit'));
    raise exception using errcode='P0099',message='Se pagó una oferta fuera de plazo.';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%anticipación%' then raise; end if;
  end;
end;
$rules$;
reset role;

-- Adelantar el vencimiento de los dos plazos en las filas ficticias.
update atempo_private.bookings set "clientUntil"='2000-01-01T00:00',"providerUntil"='2000-01-01T00:00'
  where id=current_setting('rules_test.code');
update atempo_private.bookings set "clientUntil"=null,"providerUntil"=null
  where id=current_setting('rules_test.legacy');
set local role authenticated;
do $expired$
declare
  who text;
  state_out jsonb;
  legacy text:=current_setting('rules_test.legacy');
begin
  foreach who in array array['client','provider'] loop
    begin
      perform public.atempo_as(who,jsonb_build_object('type','cancel','id',current_setting('rules_test.code')));
      raise exception using errcode='P0099',message='Se canceló una reserva aceptada fuera de plazo.';
    exception when sqlstate 'P0001' then
      if sqlerrm not like '%plazo de cancelación%' then raise; end if;
    end;
  end loop;
  state_out:=public.atempo_as('client',jsonb_build_object('type','cancel','id',legacy))->'state';
  if not exists(select 1 from jsonb_array_elements(state_out->'bookings') item where item->>'id'=legacy
      and item->>'status'='cancelled' and not (item ?| array['clientUntil','providerUntil'])) then
    raise exception 'Se modificaron los plazos de una reserva anterior.';
  end if;
end;
$expired$;
reset role;
update atempo_private.bookings set "providerUntil"="date"::text||'T'||"time" where id=current_setting('rules_test.code');
set local role authenticated;
do $replace$
declare
  cancel_op jsonb:=jsonb_build_object('type','cancel','id',current_setting('rules_test.code'));
begin
  perform public.atempo_as('provider',cancel_op);
  perform public.atempo_as('client',cancel_op);
end;
$replace$;
reset role;

do $audit$
begin
  if not exists(select 1 from atempo_private.bookings where id=current_setting('rules_test.code') and status='cancelled')
    or (select count(*) from atempo_private.activity_log where source='pilot' and actor_role='admin'
       and kind='action' and event_name='bookingRules' and account_id=current_setting('rules_test.worker')::uuid)<>5 then
    raise exception 'Revisa la cancelación durante reemplazo o la auditoría.';
  end if;
end;
$audit$;
select 'Sengo QA · anticipación, plazos de cancelación y auditoría correctos' as resultado;
rollback;
