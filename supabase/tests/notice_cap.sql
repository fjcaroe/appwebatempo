-- Sengo QA · después de 015. Datos ficticios sin llamadas externas.
-- Solo avanzan las secuencias.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  worker uuid:=gen_random_uuid();
  client_id uuid:=gen_random_uuid();
  svc text:=gen_random_uuid()::text;
  zone text:=gen_random_uuid()::text;
begin
  perform set_config('cap_test.worker',worker::text,true);
  perform set_config('cap_test.client',client_id::text,true);
  perform set_config('cap_test.svc',svc,true);
  perform set_config('cap_test.zone',zone,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    values(worker,'authenticated','authenticated',worker::text||'@example.test',now(),now(),now());
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,14500,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (worker,'provider','Prestador QA','+56985201453','1980-01-01',true,true,null),
    (client_id,'client','Cliente QA','+56985201452','1980-01-01',true,false,worker),
    (gen_random_uuid(),'admin','Administración QA','+56985201451','1980-01-01',true,false,worker);
  update atempo_private.profiles set professional=jsonb_build_object('title','Prueba','bio','Prueba de plazos.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),'years',1,'photo','',
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','12:00') where id=worker;
end;
$fixtures$;

set local role authenticated;
do $limits$
declare
  rules jsonb:='{"type":"bookingRules","lead":0,"client":10080,"provider":10080}';
  stamp timestamp:=date_trunc('minute',now() at time zone 'America/Santiago');
  start_at timestamp:=stamp::date+1+time '09:00';
  cutoff text;
  cap int;
  invalid jsonb;
  result jsonb;
  request jsonb:=jsonb_build_object('type','book','areaId',current_setting('cap_test.zone'),
    'serviceId',current_setting('cap_test.svc'),'price',14500,'card','debit','date',start_at::date);
  previous text;
begin
  perform set_config('request.jwt.claim.sub',current_setting('cap_test.worker'),true);
  foreach invalid in array array['-1'::jsonb,'100'::jsonb,'25.5'::jsonb,'"25"'::jsonb,'null'::jsonb] loop
    begin
      perform public.atempo_as('admin',rules||jsonb_build_object('noticeCap',invalid));
      raise exception using errcode='P0099',message='Se aceptó un porcentaje inválido.';
    exception when sqlstate 'P0001' then
      if sqlerrm not like '%límite de aviso%' then raise; end if;
    end;
  end loop;
  foreach cap in array array[0,25,99] loop
    result:=public.atempo_as('admin',rules||jsonb_build_object('noticeCap',cap));
    if result#>'{state,noticeCap}' is distinct from to_jsonb(cap) then
      raise exception 'No se guardó el límite de % %%.',cap;
    end if;
    result:=public.atempo_book_once(gen_random_uuid(),'client',request||jsonb_build_object('time',to_char(start_at,'HH24:MI')));
    cutoff:=to_char(start_at-make_interval(mins=>floor(extract(epoch from (start_at-stamp))*cap/6000)::int),
      'YYYY-MM-DD"T"HH24:MI');
    if result#>'{state,noticeCap}' is distinct from to_jsonb(cap) or not exists(
      select 1 from jsonb_array_elements(result#>'{state,bookings}') b where b->>'id'=result->>'id'
        and b->>'status'='pending' and b->>'clientUntil'=cutoff and b->>'providerUntil'=cutoff
    ) then raise exception 'El aviso de % %% no respeta la anticipación inicial.',cap; end if;
    if cap=25 then
      previous:=cutoff;
      perform set_config('cap_test.pending',result->>'id',true);
    elsif cap=99 then
      perform set_config('cap_test.accepted',result->>'id',true);
      perform public.atempo_as('provider',jsonb_build_object('type','accept','id',result->>'id'));
    end if;
    start_at:=start_at+interval '1 hour';
  end loop;
  -- Un cliente anterior a 015 puede guardar las reglas sin el campo opcional.
  result:=public.atempo_as('admin',rules);
  if result#>>'{state,noticeCap}' is distinct from '99' or not exists(
    select 1 from jsonb_array_elements(result#>'{state,bookings}') b
      where b->>'id'=current_setting('cap_test.pending') and b->>'clientUntil'=previous
  ) then raise exception 'Cambió un plazo fijado o se perdió el porcentaje al omitir el campo.'; end if;
end;
$limits$;
reset role;

-- Simular que se cumplió la hora en una solicitud pendiente y otra aceptada.
update atempo_private.bookings set "date"=(now() at time zone 'America/Santiago')::date-1,
  "clientUntil"='2000-01-01T00:00',"providerUntil"='2000-01-01T00:00'
  where id in (current_setting('cap_test.pending'),current_setting('cap_test.accepted'));
set local role authenticated;
do $refund$
begin
  begin
    perform public.atempo_as('client',jsonb_build_object('type','cancel','id',current_setting('cap_test.accepted')));
    raise exception using errcode='P0099',message='Se permitió cancelar tarde una reserva aceptada.';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%plazo de cancelación%' then raise; end if;
  end;
  perform public.atempo_as('client',jsonb_build_object('type','cancel','id',current_setting('cap_test.pending')));
end;
$refund$;
reset role;
do $checks$
declare
  code text:=current_setting('cap_test.pending');
  customer uuid:=current_setting('cap_test.client')::uuid;
begin
  if not exists(select 1 from atempo_private.bookings where id=code and status='cancelled'
    and "providerId" is null and "cancelledBy"=customer and not paid)
    or not exists(select 1 from atempo_private.notices where "bookingId"=code and "userId"=customer
      and body like '%reembolso completo%')
    or not exists(select 1 from atempo_private.activity_log where event_name='cancel' and booking_ref=code
      and profile_id=customer and source='pilot') then
    raise exception 'No quedó registrada la devolución simulada de la solicitud pendiente.';
  end if;
end;
$checks$;
select 'Sengo QA · porcentajes de aviso y devolución de solicitudes sin asignar correctos' as resultado;
rollback;
