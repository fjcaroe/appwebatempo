-- Sengo QA · después de 014. Dos clientes y tres prestadores ficticios.
-- Solo avanzan las secuencias. Ejecutar como propietario en una transacción.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  owner_id uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  second_id uuid:=gen_random_uuid();
  third_id uuid:=gen_random_uuid();
  area text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
  listing text:=gen_random_uuid()::text;
  extra text:=gen_random_uuid()::text;
begin
  perform set_config('limits_test.owner',owner_id::text,true);
  perform set_config('limits_test.first',a::text,true);
  perform set_config('limits_test.second',b::text,true);
  perform set_config('limits_test.post',listing,true);
  perform set_config('limits_test.extra',extra,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select u,'authenticated','authenticated',u::text||'@example.test',now(),now(),now()
      from unnest(array[owner_id,b,second_id,third_id]) t(u);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (owner_id,'provider','Prestador QA','+56985201453','1980-01-01',true,true,null),
    (a,'client','Primer cliente','+56985201452','1980-01-01',true,false,owner_id),
    (gen_random_uuid(),'admin','Administración QA','+56985201451','1980-01-01',true,false,owner_id),
    (b,'client','Segundo cliente','+56985201454','1980-01-01',true,false,null),
    (second_id,'provider','Segundo prestador','+56985201455','1980-01-01',true,false,null),
    (third_id,'provider','Tercer prestador','+56985201456','1980-01-01',true,false,null);
  insert into atempo_private.areas(id,name,active) values(area,'Zona '||area,true);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  update atempo_private.profiles set professional=jsonb_build_object('title','Prueba','bio','Ficha de prueba del mural.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(area),'years',1,'photo','',
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','12:00')
    where id in (owner_id,second_id,third_id);
  insert into atempo_private.board_posts(id,provider_id,area_id,title,description)
    values(listing,owner_id,area,'Paseo de mascotas','Una hora de paseo.'),
      (extra,third_id,area,'Encargos especiales','Una hora de encargos.');
  update atempo_private.settings set lead_minutes=60,board_base=10000;
end;
$fixtures$;

set local role authenticated;
do $first_booking$
declare
  listing text:=current_setting('limits_test.post');
  slot_day date:=(now() at time zone 'America/Santiago')::date+1;
  bid text;
begin
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.owner'),true);
  bid:=public.atempo_as('client',jsonb_build_object('type','boardOffer','postId',listing,
    'date',slot_day,'time','09:00','amount',17349))->>'id';
  perform public.atempo_as('provider',jsonb_build_object('type','boardDecide','id',bid,'accept',true));
  perform public.atempo_as('client',jsonb_build_object('type','boardBook','id',bid,'amount',17349,'card','debit'));
  perform public.atempo_as('admin','{"type":"boardPrice","price":12000}');
end;
$first_booking$;
reset role;

-- Emular el precio histórico que guardaba 011 en un servicio compartido.
update atempo_private.services set price=17349 where id='mural-'||current_setting('limits_test.post');
set local role authenticated;
do $second_booking$
declare
  listing text:=current_setting('limits_test.post');
  slot_day date:=(now() at time zone 'America/Santiago')::date+1;
  bid text;
  state_out jsonb;
  demand jsonb:=jsonb_build_object('type','boardOffer','postId',listing,'date',slot_day,'time','11:00','amount',14500);
begin
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.second'),true);
  bid:=public.atempo_act(demand||'{"time":"10:00"}'::jsonb)->>'id';
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.owner'),true);
  perform public.atempo_as('provider',jsonb_build_object('type','boardDecide','id',bid,'accept',true));
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.second'),true);
  state_out:=public.atempo_act(jsonb_build_object('type','boardBook','id',bid,'amount',14500,'card','debit'))->'state';
  if not exists(select 1 from jsonb_array_elements(state_out->'services') s where s->>'id'='mural-'||listing
      and s->>'price'='12000' and s->>'active'='false')
    or state_out#>>'{bookings,0,price}' is distinct from '14500'
    or exists(select 1 from jsonb_array_elements(state_out#>'{board,offers}') f where f->>'amount'='17349') then
    raise exception 'El segundo cliente vio precios ajenos o no se respetó su oferta.';
  end if;
  perform set_config('limits_test.other_bid',public.atempo_act(demand)->>'id',true);
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.owner'),true);
  if public.atempo_as('client')#>>'{bookings,0,price}' is distinct from '17349' then
    raise exception 'El cambio de tarifa alteró la reserva inicial.';
  end if;
  bid:=public.atempo_as('client',demand)->>'id';
  perform set_config('limits_test.old_bid',bid,true);
  perform public.atempo_as('provider',jsonb_build_object('type','boardDecide','id',bid,'accept',true));
end;
$second_booking$;
reset role;

-- Completar la cuota de diez con nueve ofertas vigentes en otros avisos.
with fillers as (
  insert into atempo_private.board_posts(provider_id,area_id,title,description)
    select case when n<=4 then p.provider_id else q.id end,p.area_id,'Auxiliar '||n,'Ayuda por una hora.'
    from atempo_private.board_posts p join atempo_private.profiles q on q.professional->'areaIds' ? p.area_id
      and q.name='Segundo prestador'
    cross join generate_series(1,9) t(n) where p.id=current_setting('limits_test.post')
    returning id
)
insert into atempo_private.board_offers(post_id,client_id,work_day,start_hour,amount)
  select id,current_setting('limits_test.first')::uuid,(now() at time zone 'America/Santiago')::date+8,'10:00',14000
    from fillers;
set local role authenticated;
do $limits$
declare
  listing text:=current_setting('limits_test.post');
  day_qa date:=(now() at time zone 'America/Santiago')::date+9;
  demand jsonb:=jsonb_build_object('type','boardOffer','postId',listing,'date',day_qa,'time','11:00','amount',15500);
  state_out jsonb;
  replacement text;
begin
  begin
    perform public.atempo_as('client',demand||jsonb_build_object('postId',current_setting('limits_test.extra')));
    raise exception using errcode='P0099',message='El cliente superó las diez ofertas.';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%diez ofertas%' then raise; end if;
  end;
  perform public.atempo_as('admin','{"type":"bookingRules","lead":10080,"client":120,"provider":240}');
  replacement:=public.atempo_as('client',demand)->>'id';
  perform public.atempo_as('admin','{"type":"bookingRules","lead":0,"client":120,"provider":240}');
  state_out:=public.atempo_as('client');
  if not exists(select 1 from jsonb_array_elements(state_out#>'{board,offers}') f
      where f->>'id'=current_setting('limits_test.old_bid') and f->>'status'='withdrawn')
    or not exists(select 1 from jsonb_array_elements(state_out#>'{board,offers}') f
      where f->>'id'=replacement and f->>'status'='pending')
    or (select count(*) from jsonb_array_elements(state_out#>'{board,offers}') f
      where f->>'status' in ('pending','accepted'))<>10 then
    raise exception 'Las ofertas vencidas no se retiraron al volver a ofertar.';
  end if;
  perform set_config('request.jwt.claim.sub',current_setting('limits_test.second'),true);
  if not exists(select 1 from jsonb_array_elements(public.atempo_state()#>'{board,offers}') f
      where f->>'id'=current_setting('limits_test.other_bid') and f->>'status'='pending') then
    raise exception 'Se retiró la oferta de otro cliente.';
  end if;
end;
$limits$;
reset role;
select 'Sengo QA · precios privados, ofertas vencidas y cuota del mural correctos' as resultado;
rollback;
