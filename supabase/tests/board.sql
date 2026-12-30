-- Sengo QA · prueba de 011 con perfiles ficticios. Solo avanzan secuencias.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixtures$
declare
  provider uuid:=gen_random_uuid();
  backup uuid:=gen_random_uuid();
  customer uuid:=gen_random_uuid();
  unrelated uuid:=gen_random_uuid();
  zone text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
  api_role name;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(api_role,'atempo_private.board_change(jsonb)','EXECUTE')
       or has_function_privilege(api_role,'atempo_private.board_state(atempo_private.profiles,timestamp)','EXECUTE')
       or has_table_privilege(api_role,'atempo_private.board_posts','SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege(api_role,'atempo_private.board_offers','SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'Acceso directo al mural.'; end if;
  end loop;
  perform set_config('mural_test.provider',provider::text,true);
  perform set_config('mural_test.backup',backup::text,true);
  perform set_config('mural_test.unrelated',unrelated::text,true);
  perform set_config('mural_test.zone',zone,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select u,'authenticated','authenticated',u::text||'@example.test',now(),now(),now()
    from unnest(array[provider,backup,unrelated]) a(u);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,qa_owner) values
    (provider,'provider','Prestador QA','+56985201453','1980-01-01',true,true,null),
    (customer,'client','Cliente QA','+56985201452','1980-01-01',true,false,provider),
    (gen_random_uuid(),'admin','Administración QA','+56985201451','1980-01-01',true,false,provider),
    (backup,'provider','Suplente QA','+56985201450','1980-01-01',true,false,null),
    (unrelated,'client','Otra persona','+56985201454','1980-01-01',true,false,null);
  update atempo_private.profiles set professional=jsonb_build_object('title','Prueba','bio','Ficha de prueba del mural.',
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(zone),'years',1,'photo','',
    'days',jsonb_build_array(1,2,3,4,5,6,7),'start','09:00','end','11:00') where id in (provider,backup);
end;
$fixtures$;

set local role anon;
do $anonymous$
begin
  perform public.atempo_track('demo','provider',gen_random_uuid(),
    '[{"kind":"view","event":"view","page":"mural"},{"kind":"action","event":"boardPost","page":"mural"}]');
end;
$anonymous$;
reset role;
set local role authenticated;
do $board$
declare
  provider text:=current_setting('mural_test.provider');
  backup text:=current_setting('mural_test.backup');
  zone text:=current_setting('mural_test.zone');
  day_qa date:=(now() at time zone 'America/Santiago')::date+1;
  post jsonb:=jsonb_build_object('type','boardPost','title','Paseo de perros QA','description','Una hora de paseo.','areaId',zone);
  listing text;
  demand jsonb;
  payment jsonb;
  bid text;
  code text;
  result jsonb;
  item jsonb;
begin
  perform set_config('request.jwt.claim.sub',provider,true);
  perform public.atempo_as('admin','{"type":"boardPrice","price":10000}');
  perform public.atempo_track('pilot','client',gen_random_uuid(),'[{"kind":"view","event":"view","page":"mural"}]');
  begin
    perform public.atempo_as('client',post);
    raise exception using errcode='P0099',message='Un cliente publicó un aviso.';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.atempo_act(post||'{"description":"Mi número 9 8010 0123"}'::jsonb);
    raise exception using errcode='P0099',message='Se publicó un teléfono.';
  exception when sqlstate 'P0001' then null; end;
  listing:=public.atempo_as('provider',post)->>'id';
  perform set_config('mural_test.listing',listing,true);
  select a into item from jsonb_array_elements(public.atempo_as('client')#>'{board,posts}') a where a->>'id'=listing;
  if item is null or item ? 'providerId' or item::text like '%985201453%'
     or (item->'slots' ? (day_qa::text||'T09:00')) is not true then
    raise exception 'Horarios o privacidad del aviso incorrectos.';
  end if;
  demand:=jsonb_build_object('type','boardOffer','amount',15000,'date',day_qa,'time','09:00','postId',listing);
  begin
    perform public.atempo_as('client',demand||'{"amount":9999}'::jsonb);
    raise exception using errcode='P0099',message='Se aceptó una oferta bajo el mínimo.';
  exception when sqlstate 'P0001' then null; end;
  begin
    perform public.atempo_as('client',demand||'{"time":"15:00"}'::jsonb);
    raise exception using errcode='P0099',message='Se aceptó una hora fuera de la ficha.';
  exception when sqlstate 'P0001' then null; end;
  bid:=public.atempo_as('client',demand)->>'id';
  perform public.atempo_as('provider',jsonb_build_object('type','boardDecide','id',bid,'accept',false));
  bid:=public.atempo_as('client',demand)->>'id';
  perform public.atempo_as('client',jsonb_build_object('type','boardWithdraw','id',bid));
  bid:=public.atempo_as('client',demand)->>'id';
  payment:=jsonb_build_object('type','boardBook','id',bid,'amount',15000,'card','debit');
  begin
    perform public.atempo_as('client',payment);
    raise exception using errcode='P0099',message='Se pagó una oferta pendiente.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('mural_test.unrelated'),true);
  if (public.atempo_state()#>'{board,offers}') is distinct from '[]'::jsonb then
    raise exception 'Una oferta privada se mostró a otro cliente.';
  end if;
  perform set_config('request.jwt.claim.sub',backup,true);
  begin
    perform public.atempo_act(jsonb_build_object('type','boardDecide','id',bid,'accept',true));
    raise exception using errcode='P0099',message='Otro prestador aceptó la oferta.';
  exception when sqlstate 'P0001' then null; end;
  perform public.atempo_act(post);
  perform set_config('request.jwt.claim.sub',provider,true);
  perform public.atempo_as('provider',jsonb_build_object('type','boardDecide','id',bid,'accept',true));
  perform public.atempo_as('admin','{"type":"boardPrice","price":20000}');
  begin
    perform public.atempo_as('client',payment||'{"amount":20000}'::jsonb);
    raise exception using errcode='P0099',message='Se sustituyó la oferta acordada.';
  exception when sqlstate 'P0001' then null; end;
  result:=public.atempo_as('client',payment);
  code:=result->>'id';
  perform set_config('mural_test.code',code,true);
  if code is null or result#>>'{state,bookings,0,status}' is distinct from 'accepted'
     or result#>>'{state,bookings,0,providerId}' is distinct from provider
     or result#>>'{state,bookings,0,price}' is distinct from '15000'
     or not exists(select 1 from jsonb_array_elements(result#>'{state,services}') a
       where a->>'id'='mural-'||listing and a->>'name'=post->>'title' and a->>'active'='false') then
    raise exception 'Reserva del mural incorrecta.';
  end if;
  result:=public.atempo_as('client',payment);
  if result->>'id' is distinct from code or result->>'replayed' is distinct from 'true' then
    raise exception 'Falló el reintento de pago.';
  end if;
  begin
    perform public.atempo_as('admin',jsonb_build_object('type','service','id','mural-'||listing,
      'name','Servicio indebido','active',true,'price',12345));
    raise exception using errcode='P0099',message='El aviso se activó en el catálogo.';
  exception when sqlstate 'P0001' then null; end;
  bid:=public.atempo_as('client',demand||'{"amount":20000,"time":"10:00"}'::jsonb)->>'id';
  result:=public.atempo_as('admin',jsonb_build_object('type','boardClose','id',listing));
  if not exists(select 1 from jsonb_array_elements(result#>'{state,board,offers}') a where a->>'id'=bid
      and a->>'status'='withdrawn') then raise exception 'El cierre dejó una oferta en curso.'; end if;
  perform public.atempo_as('provider',jsonb_build_object('type','cancel','id',code));
  perform set_config('request.jwt.claim.sub',backup,true);
  result:=public.atempo_act(jsonb_build_object('type','accept','id',code));
  if result#>>'{state,bookings,0,providerId}' is distinct from backup then raise exception 'Falló el reemplazo.'; end if;
end;
$board$;
reset role;

do $checks$
declare
  code text:=current_setting('mural_test.code');
begin
  if (select count(*) from atempo_private.bookings where "serviceId"='mural-'||current_setting('mural_test.listing'))<>1
    or (select count(*) from atempo_private.activity_log where booking_ref=code and event_name='boardBook')<>1
    or (select count(*) from atempo_private.notices where "bookingId"=code)<>5
    or not exists(select 1 from atempo_private.bookings b,atempo_private.settings s
       where b.id=code and b.price=15000 and b.commission=round(15000*s.fee/100.0)::integer) then
    raise exception 'Revisa los avisos, auditoría, duplicados o comisión del mural.';
  end if;
end;
$checks$;
select 'Sengo QA · mural, privacidad, negociación, pago y reemplazo correctos' as resultado;
rollback;
