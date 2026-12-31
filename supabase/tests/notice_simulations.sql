-- Después de 019. Ejecutar como propietario en una base efímera sin pendientes.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
set local search_path=pg_catalog,atempo_private;

do $test$
declare
  api_role name;
  batch int;
  client uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  booking text;
  first_id uuid;
  altered_id uuid;
  changed_id uuid;
  mailbox text;
begin
  if exists(select from notice_simulations where outcome='pending') then
    raise exception 'Utiliza una base de pruebas sin avisos pendientes.';
  end if;
  if not exists(select from cron.job where jobname='sengo-qa-notice-simulation'
      and active and schedule='* * * * *' and command='select atempo_private.simulate_notices(25)') then
    raise exception 'Falta el programa de avisos simulados.';
  end if;
  if not (select relrowsecurity from pg_class where oid='notice_simulations'::regclass)
    or exists(select from pg_attribute where attrelid='notice_simulations'::regclass
      and attnum>0 and not attisdropped and attname not in
      ('notice_id','fingerprint','queued_at','outcome','processed_at')) then
    raise exception 'La simulación debe ser privada y guardar solo metadatos.';
  end if;
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(api_role,'notice_simulations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      or has_function_privilege(api_role,'simulate_notices(int)','EXECUTE')
      or has_function_privilege(api_role,'queue_notice_simulation()','EXECUTE')
      or has_function_privilege(api_role,'notice_fingerprint(notices)','EXECUTE') then
      raise exception 'El rol de API puede acceder a las simulaciones.';
    end if;
  end loop;
  foreach batch in array array[null,0,-1,51] loop
    begin
      perform simulate_notices(batch);
      raise exception 'Se aceptó un tamaño de lote inválido.';
    exception when invalid_parameter_value then null;
    end;
  end loop;

  insert into auth.users(id,email) select id,id::text||'@example.test'
    from unnest(array[client,worker]) u(id);
  insert into profiles(id,role,name,phone,birth,verified) values
    (client,'client','Cliente QA','+56900000001','1990-01-01',true),
    (worker,'provider','Prestador QA','+56900000002','1990-01-01',true);
  insert into bookings("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status)
    values(client,worker,'s1','area1',current_date+5,'09:00',15000,1800,'debit','accepted')
    returning id into booking;
  -- Auth no es un contacto. Un cambio de contacto posterior tampoco debe
  -- incorporar avisos viejos. Solo se admite el dominio reservado exacto.
  insert into notices("userId","bookingId",subject,body)
    values(client,booking,'Reserva confirmada · '||booking,'Sin contacto.');
  foreach mailbox in array array['ficticio@example.org','otro@example.test.example.org','otro@sub.example.test'] loop
    insert into notification_contacts(account_id,email) values(client,mailbox)
      on conflict (account_id) do update set email=excluded.email;
    insert into notices("userId","bookingId",subject,body)
      values(client,booking,'Reserva confirmada · '||booking,'Dominio no permitido.');
  end loop;
  update notification_contacts set email='cliente+1@example.test' where account_id=client;
  insert into notification_contacts(account_id,email) values(worker,'prestador@example.test');
  insert into notices("userId","bookingId",subject,body)
    values(worker,booking,'Liquidación simulada · '||booking,'Solo en la campana.');
  update notices set "read"=true where "bookingId"=booking;
  if simulate_notices()<>0 then raise exception 'Se procesó un aviso no elegible.'; end if;

  insert into notices("userId","bookingId",subject,body)
    values(client,booking,'Reserva confirmada · '||booking,'Primero.') returning id into first_id;
  update notices set "read"=true where id=first_id;
  update notification_contacts set email='nuevo@example.test' where account_id=client;
  insert into notices("userId","bookingId",subject,body)
    values(client,booking,'Reserva cancelada · '||booking,'No modificar.') returning id into altered_id;
  insert into notices("userId","bookingId",subject,body)
    values(worker,booking,'Asignación liberada · '||booking,'Original.') returning id into changed_id;
  update notices set "mailTo"='otro@example.test' where id=altered_id;
  update notices set body='Otro texto.' where id=changed_id;
  insert into notices("userId","bookingId",subject,body)
    select worker,booking,'Buscando reemplazo · '||booking,'Aviso '||i from generate_series(1,25) i;
  -- Fijar la prioridad incluso si dos inserciones comparten el mismo milisegundo.
  update notice_simulations set queued_at=queued_at-interval '1 minute' where notice_id=first_id;
  begin
    if simulate_notices(1)<>1 then raise exception 'No se pudo tomar el primer aviso.'; end if;
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null;
  end;
  if (select count(*) from notice_simulations where outcome='pending')<>28
    or simulate_notices(1)<>1 then raise exception 'El rollback perdió un aviso.'; end if;
  if not exists(select from notice_simulations where notice_id=first_id
      and outcome='simulated' and processed_at is not null) then
    raise exception 'Se alteró el destino original, la prioridad o el estado de lectura.';
  end if;
  if simulate_notices()<>25 then raise exception 'No se respetó el cupo predeterminado.'; end if;
  if simulate_notices(50)<>2 then raise exception 'Se perdieron avisos tras completar el lote.'; end if;
  if simulate_notices()<>0 or (select count(*) from notice_simulations
       where notice_id in (altered_id,changed_id) and outcome='rejected')<>2
    or (select count(*) from notice_simulations s join notices n on n.id=s.notice_id
        where n."bookingId"=booking and s.outcome='simulated')<>26 then
    raise exception 'Duplicación, pérdida de avisos o simulación con contenido alterado.';
  end if;
  delete from notices where id=first_id;
  if exists(select from notice_simulations where notice_id=first_id) then
    raise exception 'Los metadatos sobrevivieron al aviso.';
  end if;
end;
$test$;

set local role authenticated;
do $denied$
begin
  begin
    perform atempo_private.simulate_notices(1);
    raise exception 'Un usuario pudo ejecutar el programa.';
  exception when insufficient_privilege then null;
  end;
end;
$denied$;
rollback;
