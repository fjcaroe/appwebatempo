-- Sengo QA · después de 012. Ejecutar como propietario. Solo datos de prueba.
-- La secuencia de reservas y el contador de eventos pueden avanzar.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $fixtures$
declare
  customer uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  admin_id uuid:=gen_random_uuid();
  svc text:=gen_random_uuid()::text;
  zone text:=gen_random_uuid()::text;
  api_role name;
  test_id text;
  future_date date:=(now() at time zone 'America/Santiago')::date + 30;
  task record;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(api_role,'atempo_private.payout_entries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      or has_function_privilege(api_role,'atempo_private.settle_weekly(timestamptz,uuid)','EXECUTE')
      or has_function_privilege(api_role,'atempo_private.next_payout(timestamp,int,int)','EXECUTE')
      or has_function_privilege(api_role,'atempo_private.record_payout()','EXECUTE')
      or has_function_privilege(api_role,'atempo_private.prepare_payout()','EXECUTE') then
      raise exception 'Se expuso la automatización de QA.';
    end if;
  end loop;
  if not exists(select 1 from cron.job where jobname='sengo-qa-weekly-payout' and active
    and schedule='0 * * * *' and command='select atempo_private.settle_weekly()') then
    raise exception 'No se registró el programa de liquidación en QA.';
  end if;
  update atempo_private.settings set payout_day=4,payout_hour=9;
  if atempo_private.next_payout('2027-01-03 23:59:59',1,0) <> date '2027-01-04'
    or atempo_private.next_payout('2027-01-04 00:00:00',1,0) <> date '2027-01-11'
    or atempo_private.next_payout('2026-12-31 22:00:00',7,23) <> date '2027-01-03' then
    raise exception 'Próximo corte incorrecto en el cambio de semana.';
  end if;
  perform set_config('weekly_test.worker',worker::text,true);
  perform set_config('weekly_test.admin',admin_id::text,true);
  insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
    select id,'authenticated','authenticated',id::text||'@example.test',now(),now(),now()
      from unnest(array[customer,worker,admin_id]) u(id);
  insert into atempo_private.services(id,name,price,active) values(svc,'Servicio '||svc,20000,true);
  insert into atempo_private.areas(id,name,active) values(zone,'Zona '||zone,true);
  insert into atempo_private.profiles(id,role,name,phone,birth,verified) values
    (worker,'provider','Prestador QA','+56900000001','1980-01-01',true),
    (customer,'client','Cliente QA','+56900000002','1980-01-01',true),
    (admin_id,'admin','Administración QA','+56900000003','1980-01-01',true);
  for task in select * from (values
    ('winter','2026-06-21','2026-06-21T18:00:00-04'),
    ('sunday','2026-12-27','2026-12-27T23:59:59-03'),
    ('monday','2026-12-28','2026-12-28T00:00:00-03'),
    ('manual','2026-12-25','2026-12-25T15:00:00-03'),
    ('legacy','2026-12-26','2026-12-26T14:00:00-03')
  ) as f(label,visit_date,finished) loop
    future_date:=future_date+1;
    insert into atempo_private.bookings("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status)
      values(customer,worker,svc,zone,future_date,'10:00',20000,3000,'debit','accepted') returning id into test_id;
    update atempo_private.bookings set "date"=task.visit_date::date,status='completed',
      "completedAt"=task.finished::timestamptz where id=test_id;
    perform set_config('weekly_test.'||task.label,test_id,true);
  end loop;
  -- Antes de 012, las reservas pendientes de liquidación no tenían fecha asignada.
  update atempo_private.bookings set "payoutDue"=null where id=current_setting('weekly_test.legacy');
  insert into atempo_private.bookings("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status)
    values(customer,worker,svc,zone,future_date+1,'10:00',20000,3000,'credit','accepted') returning id into test_id;
  perform set_config('weekly_test.reschedule',test_id,true);
  if (select "payoutDue" from atempo_private.bookings where id=current_setting('weekly_test.sunday'))
      is distinct from date '2026-12-31'
    or (select "payoutDue" from atempo_private.bookings where id=current_setting('weekly_test.monday'))
      is distinct from date '2027-01-07' then
    raise exception 'El cierre semanal no respetó la fecha local.';
  end if;
end;
$fixtures$;

set local role authenticated;
do $manual$
declare
  code text:=current_setting('weekly_test.manual');
  state_out jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('weekly_test.admin'),true);
  state_out:=public.atempo_act(jsonb_build_object('type','payout','ids',jsonb_build_array(code)))->'state';
  if state_out->'weekly' is distinct from '{"day":4,"hour":9}'::jsonb
    or state_out#>>'{weeklyPayout,hour}' is distinct from '09:00'
    or extract(isodow from (state_out#>>'{weeklyPayout,nextDate}')::date) is distinct from 4
    or not exists(select 1 from jsonb_array_elements(state_out->'bookings') b
      where b->>'id'=code and b->>'payoutMode'='manual' and b->>'paidAt' is not null) then
    raise exception 'Falta la fecha o el registro manual en el panel.';
  end if;
end;
$manual$;
reset role;

do $clock$
declare
  worker uuid:=current_setting('weekly_test.worker')::uuid;
begin
  if atempo_private.settle_weekly('2026-06-25T12:59:59Z',worker)<>0 then raise exception 'Invierno anticipado.'; end if;
  if atempo_private.settle_weekly('2026-06-25T13:00:00Z',worker)<>1 then raise exception 'Fallo de invierno.'; end if;
  if atempo_private.settle_weekly('2026-12-31T11:59:59Z',worker)<>0 then raise exception 'Verano anticipado.'; end if;
  if atempo_private.settle_weekly('2026-12-31T12:00:00Z',worker)<>1 then raise exception 'Fallo de verano.'; end if;
  if atempo_private.settle_weekly('2026-12-31T12:00:01Z',worker)<>0 then raise exception 'Liquidación duplicada.'; end if;
  if (select count(*) from atempo_private.bookings where "providerId"=worker and paid)<>3
    or (select count(*) from atempo_private.payout_entries where provider_id=worker and mode='manual')<>1
    or (select count(*) from atempo_private.payout_entries where provider_id=worker and mode='weekly' and net=17000)<>2
    or (select count(*) from atempo_private.notices where "userId"=worker and subject like 'Liquidación simulada%')<>3 then
    raise exception 'Los comprobantes no coinciden con los servicios de prueba.';
  end if;
end;
$clock$;

set local role authenticated;
do $audit$
declare
  code text:=current_setting('weekly_test.sunday');
  report jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('weekly_test.admin'),true);
  begin
    perform public.atempo_act(jsonb_build_object('type','payout','ids',jsonb_build_array(code,current_setting('weekly_test.legacy'))));
    raise exception using errcode='P0099',message='El registro manual aceptó una reserva ya pagada.';
  exception when sqlstate 'P0001' then null; end;
  report:=public.atempo_activity(null,7,'pilot',code,'action',null);
  if report#>>'{summary,actions}' is distinct from '1'
    or report#>>'{summary,accounts}' is distinct from '0'
    or report#>>'{summary,visits}' is distinct from '0'
    or report#>>'{rows,0,event}' is distinct from 'autoPayout'
    or report#>>'{rows,0,alias}' is distinct from 'sistema' then
    raise exception 'La actividad atribuyó el pago a una persona.';
  end if;
  perform set_config('request.jwt.claim.sub',current_setting('weekly_test.worker'),true);
  if not exists(select 1 from jsonb_array_elements(public.atempo_state()->'notices') n
    where n->>'bookingId'=code and n->>'body' like '%17.000%') then
    raise exception 'Falta el aviso privado con el valor neto.';
  end if;
end;
$audit$;
reset role;

do $catchup$
declare
  worker uuid:=current_setting('weekly_test.worker')::uuid;
begin
  if atempo_private.settle_weekly('2027-01-08T12:00:00Z',worker)<>1 then raise exception 'No recuperó el corte omitido.'; end if;
  if (select paid from atempo_private.bookings where id=current_setting('weekly_test.legacy'))
     or (select count(*) from atempo_private.payout_entries where provider_id=worker)<>4 then
    raise exception 'Se modificó una reserva anterior a la activación.';
  end if;
end;
$catchup$;

-- La edición del horario no debe reabrir las cuatro liquidaciones previas.
update atempo_private.bookings set status='completed',"completedAt"=now()
  where id=current_setting('weekly_test.reschedule');
set local role authenticated;
do $settings$
declare
  state_out jsonb;
  bad jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('weekly_test.worker'),true);
  begin
    perform public.atempo_act('{"type":"weeklySettings","day":7,"hour":23}');
    raise exception using errcode='P0099',message='Un prestador cambió el horario.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('weekly_test.admin'),true);
  foreach bad in array array[
    '{"day":0,"hour":8}'::jsonb,'{"day":8,"hour":9}','{"day":2,"hour":24}',
    '{"day":"1","hour":9}','{"day":1,"hour":1.5}','{"day":2}','{"day":2,"hour":7,"fee":2}'
  ] loop
    begin
      perform public.atempo_act('{"type":"weeklySettings"}'::jsonb||bad);
      raise exception using errcode='P0099',message='Se aceptó un horario inválido.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  state_out:=public.atempo_act('{"type":"weeklySettings","day":7,"hour":23}')->'state';
  if state_out->'weekly' is distinct from '{"day":7,"hour":23}'::jsonb
    or state_out#>>'{weeklyPayout,hour}' is distinct from '23:00'
    or extract(isodow from (state_out#>>'{weeklyPayout,nextDate}')::date) is distinct from 7 then
    raise exception 'No se guardó el horario de administración.';
  end if;
end;
$settings$;
reset role;
do $rescheduled$
declare
  worker uuid:=current_setting('weekly_test.worker')::uuid;
  due date:=date_trunc('week',now() at time zone 'America/Santiago')::date+13;
  scheduled timestamptz:=(due+time '23:00') at time zone 'America/Santiago';
begin
  if (select "payoutDue" from atempo_private.bookings where id=current_setting('weekly_test.reschedule'))
    is distinct from due
    or (select "payoutDue" from atempo_private.bookings where id=current_setting('weekly_test.sunday'))
    is distinct from date '2026-12-31'
    or (select "payoutDue" from atempo_private.bookings where id=current_setting('weekly_test.legacy')) is not null then
    raise exception 'La reprogramación alteró registros históricos o ignoró una liquidación pendiente.';
  end if;
  if atempo_private.settle_weekly(scheduled-interval '1 second',worker)<>0 then raise exception 'Corte anticipado.'; end if;
  if atempo_private.settle_weekly(scheduled,worker)<>1 then raise exception 'Corte omitido.'; end if;
  if atempo_private.settle_weekly(scheduled,worker)<>0 then raise exception 'Corte repetido.'; end if;
  if (select count(*) from atempo_private.payout_entries where provider_id=worker)<>5 then
    raise exception 'Número de liquidaciones incorrecto.';
  end if;
end;
$rescheduled$;
select 'Sengo QA · liquidación simulada, permisos y horarios correctos' as resultado;
rollback;
