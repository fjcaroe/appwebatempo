-- Sengo QA · 008 · aplicar después de 007. Buzón de prueba sin envío externo.
begin;
set local lock_timeout='5s';

-- El contacto se guarda separado de las fichas visibles en Administración.
-- La dirección de Auth, el alias y los mecanismos de acceso no cambian.
create function atempo_private.valid_notification_email(address text) returns boolean
language sql immutable strict set search_path=pg_catalog as $$
  select octet_length(address) between 6 and 254
    and octet_length(split_part(address,'@',1)) between 1 and 64
    and address !~ '[[:cntrl:][:space:]]'
    and (address collate "C") ~ '^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
    and split_part(address,'@',2)<>'piloto.atempo.invalid'
$$;
revoke all on function atempo_private.valid_notification_email(text) from public,anon,authenticated;

create table atempo_private.notification_contacts (
  account_id uuid primary key references auth.users(id) on delete cascade,
  email text not null check (atempo_private.valid_notification_email(email))
);
alter table atempo_private.notification_contacts enable row level security;
revoke all on atempo_private.notification_contacts from public,anon,authenticated;

-- snapshot() de 005 filtra los avisos por perfil activo. El destinatario se
-- resuelve al crear el aviso por la cuenta del receptor, nunca la del emisor.
-- Las copias históricas conservan la dirección vigente en ese momento.
alter table atempo_private.notices add column "mailTo" text;
create function atempo_private.stamp_notice_contact() returns trigger
language plpgsql security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  new."mailTo":=null;
  -- Los cuatro asuntos corresponden a las operaciones de reserva de 005.
  if new.subject in ('Reserva confirmada · '||new."bookingId",'Reserva cancelada · '||new."bookingId",
                     'Buscando reemplazo · '||new."bookingId",'Asignación liberada · '||new."bookingId") then
    new."mailTo":=(select c.email from profiles p join notification_contacts c on c.account_id=p.account_id
                    where p.id=new."userId");
  end if;
  return new;
end;
$$;
revoke all on function atempo_private.stamp_notice_contact() from public,anon,authenticated;
create trigger notice_contact before insert on atempo_private.notices
  for each row execute function atempo_private.stamp_notice_contact();

-- Las RPC comprueban la sesión y agregan el contacto solo a la raíz del
-- estado del titular. Los perfiles secundarios resuelven el mismo auth.uid().
create or replace function public.atempo_state() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  perform atempo_private.check_access();
  return atempo_private.snapshot() || jsonb_build_object('contactEmail',
    (select email from notification_contacts where account_id=auth.uid()));
end;
$$;
revoke all on function atempo_private.snapshot(),public.atempo_state() from public,anon,authenticated;
grant execute on function public.atempo_state() to authenticated;

-- Conserva el despacho y el registro transaccional de 007. Validar el alta
-- antes de escribir la ficha permite seguir aceptando clientes sin el campo.
create or replace function public.atempo_act(payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  op text:=payload->>'type';
  result jsonb;
  me profiles%rowtype;
  ref text;
  contact text;
begin
  perform atempo_private.check_access();
  if op='notificationEmail' or (op='register' and payload ? 'contactEmail') then
    if jsonb_typeof(payload->'contactEmail') is distinct from 'string'
       or octet_length(payload::text)>16384 or payload ? 'actorId'
       or (op='notificationEmail' and payload - array['type','contactEmail'] <> '{}'::jsonb) then
      raise sqlstate 'PT400' using message='Solicitud de correo no válida.';
    end if;
    contact:=lower(btrim(payload->>'contactEmail'));
    if op='notificationEmail' and payload->>'contactEmail'='' then
      contact:=null;
    elsif not atempo_private.valid_notification_email(contact) then
      raise sqlstate 'PT400' using message='Revisa el correo de contacto.';
    end if;
  end if;
  case op
    when 'notificationEmail' then result:=jsonb_build_object('state',atempo_private.snapshot());
    when 'professional' then result:=atempo_private.save_professional(payload);
    when 'document','documentView','documentReview' then result:=atempo_private.review_flow(payload);
    when 'verify' then raise exception 'Usa la bandeja de revisión documental.';
    else result:=atempo_private.mutate(payload);
  end case;
  select * into me from profiles where id=atempo_private.active_profile() and account_id=auth.uid();
  if not found then raise sqlstate 'PT403' using message='Completa tu perfil primero.'; end if;
  if op='notificationEmail' or (op='register' and payload ? 'contactEmail') then
    if contact is null then
      delete from notification_contacts where account_id=me.account_id;
    else
      insert into notification_contacts(account_id,email) values(me.account_id,contact)
        on conflict(account_id) do update set email=excluded.email;
    end if;
  end if;
  if op='book' then ref:=result->>'id';
  elsif op in ('accept','cancel','complete','rate') then ref:=payload->>'id'; end if;
  if op='cancel' and me.role='provider' and exists(
    select 1 from bookings b where b.id=ref and b.status='pending'
  ) then op:='replace'; end if;
  insert into activity_log(source,visit,account_id,profile_id,actor_role,kind,event_name,booking_ref)
    values('pilot',audit_visit(),me.account_id,me.id,me.role,'action',op,
      case when ref ~ '^AT-[0-9]{1,18}$' then ref end);
  return jsonb_set(result,'{state,contactEmail}',
    coalesce((select to_jsonb(c.email) from notification_contacts c where c.account_id=me.account_id),'null'::jsonb));
end;
$$;
revoke all on function public.atempo_act(jsonb) from public,anon,authenticated;
grant execute on function public.atempo_act(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
