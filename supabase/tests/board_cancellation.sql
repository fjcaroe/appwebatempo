-- Sengo QA · cancelación del cliente en el mural con Auth local de scripts/fixtures/supabase.sql.
-- Cuentas independientes y datos ficticios. Solo avanzan las secuencias.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  worker uuid:=gen_random_uuid();
  customer uuid:=gen_random_uuid();
  outsider uuid:=gen_random_uuid();
  zone text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
begin
  perform set_config('board_cancel_test.worker',worker::text,true);
  perform set_config('board_cancel_test.customer',customer::text,true);
  perform set_config('board_cancel_test.outsider',outsider::text,true);
  perform set_config('board_cancel_test.zone',zone,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select u,'authenticated','authenticated',u::text||'@example.test',now(),now(),now()
    from unnest(array[worker,customer,outsider]) a(u);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified) values
    (worker,'provider','Prestador cancelación QA','+56900000001','1980-01-01',true),
    (customer,'client','Cliente cancelación QA','+56900000002','1980-01-01',true),
    (outsider,'client','Tercero cancelación QA','+56900000003','1980-01-01',true);
  update atempo_private.profiles set professional=jsonb_build_object(
    'title','Prueba','bio','Ficha ficticia para probar cancelaciones del mural.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),'years',1,'photo','',
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','11:00') where id=worker;
  -- Condiciones conocidas para esta regresión; el rollback restaura los parámetros.
  update atempo_private.settings set fee=12,board_base=10000,lead_minutes=60,
    client_notice=120,provider_notice=240,notice_cap=50 where id=1;
end;
$fixtures$;

set local role authenticated;
do $booking$
declare
  worker text:=current_setting('board_cancel_test.worker');
  customer text:=current_setting('board_cancel_test.customer');
  outsider text:=current_setting('board_cancel_test.outsider');
  day_qa date:=(now() at time zone 'America/Santiago')::date+1;
  slot text:=day_qa::text||'T09:00';
  listing text;
  bid text;
  code text;
  payment jsonb;
  result jsonb;
  client_state jsonb;
  provider_state jsonb;
  client_booking jsonb;
  provider_booking jsonb;
begin
  perform set_config('request.jwt.claim.sub',worker,true);
  listing:=public.atempo_act(jsonb_build_object('type','boardPost','title','Paseo de mascota cancelación QA',
    'description','Una hora de paseo de prueba.','areaId',current_setting('board_cancel_test.zone')))->>'id';
  if listing is null then raise exception 'No se creó el aviso de prueba.'; end if;
  perform set_config('board_cancel_test.listing',listing,true);

  perform set_config('request.jwt.claim.sub',customer,true);
  client_state:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(client_state#>'{board,posts}') p
      where p->>'id'=listing and p->>'active'='true' and p->'slots' ? slot)
    or exists(select 1 from jsonb_array_elements(client_state->'users') u
      where u->>'id'=worker and coalesce(u->>'phone','')<>'') then
    raise exception 'El aviso no ofrece la hora libre o revela el contacto antes de reservar.';
  end if;
  bid:=public.atempo_act(jsonb_build_object('type','boardOffer','postId',listing,
    'date',day_qa,'time','09:00','amount',15000))->>'id';
  if bid is null then raise exception 'No se creó la oferta de prueba.'; end if;
  perform set_config('board_cancel_test.bid',bid,true);
  payment:=jsonb_build_object('type','boardBook','id',bid,'amount',15000,'card','debit');

  perform set_config('request.jwt.claim.sub',worker,true);
  perform public.atempo_act(jsonb_build_object('type','boardDecide','id',bid,'accept',true));
  begin
    perform public.atempo_act(payment);
    raise exception using errcode='P0099',message='El prestador pagó la oferta del cliente.';
  exception when sqlstate 'PT403' then null; end;

  perform set_config('request.jwt.claim.sub',customer,true);
  result:=public.atempo_act(payment);
  code:=result->>'id';
  if code is null then raise exception 'No se creó la reserva pagada en el simulador.'; end if;
  perform set_config('board_cancel_test.code',code,true);
  result:=public.atempo_act(payment);
  if result->>'id' is distinct from code or result->>'replayed' is distinct from 'true' then
    raise exception 'El reintento de pago no devolvió la misma reserva.';
  end if;
  client_state:=public.atempo_state();
  perform set_config('request.jwt.claim.sub',worker,true);
  provider_state:=public.atempo_state();
  select b into client_booking from jsonb_array_elements(client_state->'bookings') b where b->>'id'=code;
  select b into provider_booking from jsonb_array_elements(provider_state->'bookings') b where b->>'id'=code;
  if client_booking is null or client_booking is distinct from provider_booking
    or client_booking->>'status' is distinct from 'accepted'
    or client_booking->>'clientId' is distinct from customer
    or client_booking->>'providerId' is distinct from worker
    or client_booking->>'price' is distinct from '15000'
    or client_booking->>'commission' is distinct from '1800'
    or client_booking->>'paid' is distinct from 'false'
    or client_booking->>'clientUntil' is null
    or (client_booking->>'clientUntil')::timestamp<=now() at time zone 'America/Santiago'
    or exists(select 1 from jsonb_array_elements(client_state#>'{board,posts}') p
      where p->>'id'=listing and p->'slots' ? slot) then
    raise exception 'Las vistas no coinciden en la reserva, sus condiciones o la hora ocupada.';
  end if;
  if not exists(select 1 from jsonb_array_elements(client_state->'users') u
      where u->>'id'=worker and u->>'phone'='+56900000001')
    or not exists(select 1 from jsonb_array_elements(provider_state->'users') u
      where u->>'id'=customer and u->>'phone'='+56900000002') then
    raise exception 'Las partes asignadas no ven su contacto recíproco.';
  end if;

  perform set_config('request.jwt.claim.sub',outsider,true);
  result:=public.atempo_state();
  if exists(select 1 from jsonb_array_elements(result->'bookings') b where b->>'id'=code)
    or exists(select 1 from jsonb_array_elements(result#>'{board,offers}') o where o->>'id'=bid)
    or exists(select 1 from jsonb_array_elements(result->'users') u where u->>'id' in (customer,worker))
    or exists(select 1 from jsonb_array_elements(result->'notices') n where n->>'bookingId'=code) then
    raise exception 'Un tercero accedió a la reserva, oferta, contactos o avisos privados.';
  end if;
  begin
    perform public.atempo_act(jsonb_build_object('type','cancel','id',code));
    raise exception using errcode='P0099',message='Un tercero canceló la reserva.';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'La reserva ya no está disponible.' then raise; end if;
  end;
end;
$booking$;

do $cancellation$
declare
  worker text:=current_setting('board_cancel_test.worker');
  customer text:=current_setting('board_cancel_test.customer');
  outsider text:=current_setting('board_cancel_test.outsider');
  listing text:=current_setting('board_cancel_test.listing');
  bid text:=current_setting('board_cancel_test.bid');
  code text:=current_setting('board_cancel_test.code');
  slot text:=((now() at time zone 'America/Santiago')::date+1)::text||'T09:00';
  cancel_op jsonb:=jsonb_build_object('type','cancel','id',code);
  result jsonb;
  client_state jsonb;
  provider_state jsonb;
  client_booking jsonb;
  provider_booking jsonb;
begin
  perform set_config('request.jwt.claim.sub',customer,true);
  client_state:=public.atempo_act(cancel_op)->'state';
  perform set_config('request.jwt.claim.sub',worker,true);
  provider_state:=public.atempo_state();
  select b into client_booking from jsonb_array_elements(client_state->'bookings') b where b->>'id'=code;
  select b into provider_booking from jsonb_array_elements(provider_state->'bookings') b where b->>'id'=code;
  if client_booking is null or client_booking is distinct from provider_booking
    or client_booking->>'status' is distinct from 'cancelled'
    or client_booking->>'cancelledBy' is distinct from customer
    or client_booking->>'paid' is distinct from 'false' then
    raise exception 'Cliente y prestador no ven la misma cancelación sin liquidar.';
  end if;
  if exists(select 1 from jsonb_array_elements(client_state->'users') u
      where u->>'id'=worker and coalesce(u->>'phone','')<>'')
    or exists(select 1 from jsonb_array_elements(provider_state->'users') u
      where u->>'id'=customer and coalesce(u->>'phone','')<>'') then
    raise exception 'La cancelación mantuvo visibles los teléfonos de la contraparte.';
  end if;
  if (select count(*) from jsonb_array_elements(client_state->'notices') n
      where n->>'bookingId'=code and n->>'body' like '%Se simuló el reembolso completo.%')<>1
    or (select count(*) from jsonb_array_elements(provider_state->'notices') n
      where n->>'bookingId'=code and n->>'subject'='Reserva cancelada · '||code)<>1 then
    raise exception 'Falta el reembolso único al cliente o el aviso de cancelación al prestador.';
  end if;

  perform set_config('request.jwt.claim.sub',customer,true);
  begin
    perform public.atempo_act(cancel_op);
    raise exception using errcode='P0099',message='Se aceptó otra cancelación de la misma reserva.';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'Esta reserva ya no se puede cancelar.' then raise; end if;
  end;
  -- Una respuesta de pago atrasada tampoco puede reabrir la reserva cancelada.
  result:=public.atempo_act(jsonb_build_object('type','boardBook','id',bid,'amount',15000,'card','debit'));
  if result->>'id' is distinct from code or result->>'replayed' is distinct from 'true' then
    raise exception 'El pago repetido tras cancelar no conserva la referencia original.';
  end if;
  client_state:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(client_state->'bookings') b where b=client_booking)
    or not exists(select 1 from jsonb_array_elements(client_state#>'{board,posts}') p
      where p->>'id'=listing and p->>'active'='true' and p->'slots' ? slot) then
    raise exception 'La recarga o el reintento alteró la cancelación o no liberó la hora al cliente.';
  end if;
  perform set_config('request.jwt.claim.sub',worker,true);
  provider_state:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(provider_state->'bookings') b where b=provider_booking) then
    raise exception 'La recarga del prestador no conserva la cancelación.';
  end if;
  perform set_config('request.jwt.claim.sub',outsider,true);
  result:=public.atempo_state();
  if not exists(select 1 from jsonb_array_elements(result#>'{board,posts}') p
      where p->>'id'=listing and p->>'active'='true' and p->'slots' ? slot)
    or exists(select 1 from jsonb_array_elements(result->'bookings') b where b->>'id'=code)
    or exists(select 1 from jsonb_array_elements(result->'notices') n where n->>'bookingId'=code) then
    raise exception 'La hora no se liberó a otro cliente o se reveló la cancelación privada.';
  end if;
end;
$cancellation$;
reset role;

do $effects$
declare
  code text:=current_setting('board_cancel_test.code');
  customer uuid:=current_setting('board_cancel_test.customer')::uuid;
  worker uuid:=current_setting('board_cancel_test.worker')::uuid;
begin
  -- Ejecutar un corte posterior al servicio también debe excluir esta cancelación.
  if atempo_private.settle_weekly(now()+interval '30 days',worker)<>0
    or not exists(select 1 from atempo_private.bookings where id=code and status='cancelled'
      and "cancelledBy"=customer and not paid and "paidAt" is null and "payoutMode" is null and "payoutDue" is null)
    or exists(select 1 from atempo_private.payout_entries where booking_id=code) then
    raise exception 'La reserva cancelada generó una liquidación al prestador.';
  end if;
  if (select count(*) from atempo_private.bookings
      where "serviceId"='mural-'||current_setting('board_cancel_test.listing'))<>1
    or not exists(select 1 from atempo_private.board_offers where id=current_setting('board_cancel_test.bid')
      and status='booked' and booking_id=code) then
    raise exception 'El reintento duplicó la reserva o alteró el vínculo de la oferta.';
  end if;
  if (select count(*) from atempo_private.notices where "bookingId"=code)<>4
    or (select count(*) from atempo_private.notices where "bookingId"=code
      and body like '%Se simuló el reembolso completo.%')<>1
    or (select count(*) from atempo_private.notices where "bookingId"=code
      and "userId"=customer and subject='Reserva cancelada · '||code)<>1
    or (select count(*) from atempo_private.notices where "bookingId"=code
      and "userId"=worker and subject='Reserva cancelada · '||code)<>1 then
    raise exception 'Los reintentos o el rechazo al tercero duplicaron avisos o reembolsos.';
  end if;
  if (select count(*) from atempo_private.activity_log where booking_ref=code and event_name='boardBook')<>1
    or (select count(*) from atempo_private.activity_log where booking_ref=code and event_name='cancel')<>1
    or not exists(select 1 from atempo_private.activity_log where booking_ref=code and event_name='cancel'
      and source='pilot' and actor_role='client' and account_id=customer and profile_id=customer)
    or exists(select 1 from atempo_private.activity_log where booking_ref=code and event_name='autoPayout') then
    raise exception 'La auditoría duplicó acciones confirmadas o atribuyó mal la cancelación.';
  end if;
end;
$effects$;
select 'Sengo QA · cancelación del cliente en mural, reembolso único, hora libre y sin liquidación correctos' as resultado;
rollback;
