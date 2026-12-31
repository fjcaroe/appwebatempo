-- Sengo QA · después de 018. Simulación privada, sin transporte ni llamadas externas.
begin;
set local lock_timeout='5s';

-- Solo se incorpora el identificador de un aviso recién creado y una huella
-- de su copia original. El borrado del aviso elimina también la simulación.
create table atempo_private.notice_simulations (
  notice_id uuid primary key references atempo_private.notices(id) on delete cascade,
  fingerprint bytea not null check (octet_length(fingerprint)=32),
  queued_at timestamptz not null default clock_timestamp(),
  outcome text not null default 'pending' check (outcome in ('pending','simulated','rejected')),
  processed_at timestamptz,
  check ((outcome='pending')=(processed_at is null))
);
alter table atempo_private.notice_simulations enable row level security;
revoke all on atempo_private.notice_simulations from public,anon,authenticated,service_role;
create index notice_simulations_pending on atempo_private.notice_simulations(queued_at,notice_id)
  where outcome='pending';

-- Leer el aviso no cambia el mensaje. La fecha se compara en el mismo instante
-- aunque la zona horaria de la sesión de pg_cron difiera de la del piloto.
create function atempo_private.notice_fingerprint(n atempo_private.notices) returns bytea
language sql stable strict security invoker set search_path=pg_catalog,pg_temp as $$
  select sha256(convert_to(jsonb_build_array(n.id,n."userId",n."bookingId",n."mailTo",
    n.subject,n.body,extract(epoch from n."createdAt"))::text,'UTF8'))
$$;
revoke all on function atempo_private.notice_fingerprint(atempo_private.notices)
  from public,anon,authenticated,service_role;

-- El BEFORE INSERT de 008 ya resolvió el contacto del titular. No se busca
-- un correo de Auth, ni se recorren los avisos previos a esta migración.
create function atempo_private.queue_notice_simulation() returns trigger
language plpgsql security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  if valid_notification_email(new."mailTo") and split_part(new."mailTo",'@',2)='example.test' then
    insert into notice_simulations(notice_id,fingerprint)
      values(new.id,notice_fingerprint(new));
  end if;
  return new;
end;
$$;
revoke all on function atempo_private.queue_notice_simulation() from public,anon,authenticated,service_role;
create trigger notice_simulation after insert on atempo_private.notices
  for each row when (new."mailTo" is not null)
  execute function atempo_private.queue_notice_simulation();

-- La toma y el resultado son una sola operación local. Una transacción
-- revertida deja los avisos pendientes para el siguiente minuto. Cada pasada
-- informa solo cuántas filas resolvió, incluidos los rechazos por alteración.
create function atempo_private.simulate_notices(batch_size integer default 25) returns integer
language plpgsql volatile security invoker set search_path=pg_catalog,atempo_private,pg_temp
set lock_timeout='5s' as $$
declare
  processed integer;
begin
  if batch_size is null or batch_size not between 1 and 50 then
    raise invalid_parameter_value using message='El lote admite de 1 a 50 avisos.';
  end if;
  with due as materialized (
    select q.notice_id, valid_notification_email(n."mailTo") and split_part(n."mailTo",'@',2)='example.test'
      and q.fingerprint=notice_fingerprint(n) as intact
    from notice_simulations q join notices n on n.id=q.notice_id
    where q.outcome='pending' order by q.queued_at,q.notice_id limit batch_size
    for update of q skip locked for share of n skip locked
  )
  update notice_simulations q set processed_at=clock_timestamp(),
    outcome=case when d.intact then 'simulated' else 'rejected' end
    from due d where q.notice_id=d.notice_id;
  get diagnostics processed=row_count;
  return processed;
end;
$$;
revoke all on function atempo_private.simulate_notices(integer) from public,anon,authenticated,service_role;

-- pg_cron y el acceso del propietario existen desde 012.
select cron.schedule('sengo-qa-notice-simulation','* * * * *','select atempo_private.simulate_notices(25)');
commit;
