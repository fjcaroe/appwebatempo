-- Sengo QA · Revisión manual de una muestra ficticia de cédula (anverso).
-- La imagen solo existe mientras está pendiente. El resultado conserva su trazabilidad.
begin;
set local lock_timeout='5s';
create table atempo_private.documents (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references atempo_private.profiles,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  image bytea,
  submitted_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewer uuid references atempo_private.profiles,
  reason text not null default '' check(length(reason)<=320),
  check ((status='pending')=(image is not null)),
  check ((status='pending')=(reviewed_at is null)),
  check ((status='pending')=(reviewer is null))
);
create unique index one_pending_doc on atempo_private.documents(owner) where status='pending';
create index document_owner_history on atempo_private.documents(owner,submitted_at desc);
create table atempo_private.document_views(
  document_id uuid references atempo_private.documents,
  reviewer uuid references atempo_private.profiles,
  viewed_at timestamptz not null default now(),
  primary key(document_id,reviewer)
);
alter table atempo_private.documents enable row level security;
alter table atempo_private.document_views enable row level security;
revoke all on atempo_private.documents,atempo_private.document_views from public,anon,authenticated;

create function atempo_private.documents_state() returns jsonb
language sql stable security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
  with latest as (
    select distinct on (d.owner) d.id,d.owner,d.status,d.submitted_at,d.reviewed_at,d.reason,d.reviewer,m.role
    from profiles m join documents d on m.role='admin' or d.owner=m.id
    where m.id=auth.uid()
    order by d.owner,d.submitted_at desc,d.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'userId',owner,'status',status,
    'submittedAt',submitted_at,'reviewedAt',reviewed_at,'reason',reason,
    'reviewerId',case when role='admin' then reviewer end)
    order by submitted_at desc),'[]'::jsonb) from latest
$$;
revoke all on function atempo_private.documents_state() from public,anon,authenticated;

create function atempo_private.review_flow(payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  uid uuid := auth.uid();
  op text := payload->>'type';
  me profiles%rowtype;
  item documents%rowtype;
  txt text;
  jpg bytea;
  decision text;
  result jsonb := '{}'::jsonb;
begin
  perform atempo_private.check_access();
  select * into me from profiles where id=uid for update;
  if not found or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>410000
    then raise exception 'Solicitud inválida.'; end if;
  if op='document' and me.role='provider' then
    if me.verified then raise exception 'Tu cuenta ya está aprobada.'; end if;
    if exists(select 1 from documents where owner=uid and status='pending') then
      raise exception 'Ya tienes una revisión en curso.'; end if;
    if (select count(*) from documents where owner=uid and submitted_at>now()-interval '24 hours')>=8 then
      raise exception 'Alcanzaste el máximo de reenvíos diarios.'; end if;
    if payload->'sample' is distinct from 'true'::jsonb then raise exception 'Confirma que la muestra es ficticia.'; end if;
    txt := payload->>'image';
    if jsonb_typeof(payload->'image') is distinct from 'string' or not starts_with(txt,'data:image/jpeg;base64,') or length(txt)>400000
      then raise exception 'Se requiere una imagen JPEG de prueba.'; end if;
    txt := substr(txt,24);
    begin
      jpg := decode(txt,'base64');
    exception when invalid_parameter_value or invalid_text_representation then raise exception 'Formato de imagen incorrecto.';
    end;
    if octet_length(jpg)<256 or substring(jpg from 1 for 3)<>decode('ffd8ff','hex')
       or substring(jpg from octet_length(jpg)-1 for 2)<>decode('ffd9','hex')
       or translate(encode(jpg,'base64'),E'\r\n','')<>txt then raise exception 'Imagen no válida.'; end if;
    insert into documents(owner,image) values(uid,jpg);
  elsif op in ('documentView','documentReview') and me.role='admin' then
    select * into item from documents where id=(payload->>'id')::uuid and status='pending' for update;
    if not found then raise exception 'Esta revisión ya no está disponible.'; end if;
    if op='documentView' then
      insert into document_views(document_id,reviewer) values(item.id,uid)
      on conflict(document_id,reviewer) do update set viewed_at=now();
      result := jsonb_build_object('image','data:image/jpeg;base64,'||translate(encode(item.image,'base64'),E'\r\n',''));
    else
      if not exists(select 1 from document_views where document_id=item.id and reviewer=uid
        and viewed_at>now()-interval '20 minutes') then raise exception 'Vuelve a abrir el documento para revisarlo.'; end if;
      decision := payload->>'decision';
      if coalesce(decision,'') not in ('approved','rejected') then raise exception 'Decisión no válida.'; end if;
      txt := case when decision='approved' then '' else btrim(coalesce(payload->>'reason','')) end;
      if decision='rejected' and (length(txt) not between 8 and 320 or txt ~ '[<>[:cntrl:]]') then
        raise exception 'Indica el motivo en una línea de 8 a 320 caracteres.'; end if;
      update profiles set verified=(decision='approved') where id=item.owner and role='provider' and not verified;
      if not found then raise exception 'El prestador ya no está pendiente.'; end if;
      update documents set status=decision,reason=txt,reviewed_at=clock_timestamp(),reviewer=uid,image=null where id=item.id;
    end if;
  else
    raise exception 'Operación no autorizada.';
  end if;
  return jsonb_build_object('state',atempo_private.snapshot())||result;
exception when invalid_text_representation then raise exception 'Identificador inválido.';
end;
$$;
revoke all on function atempo_private.review_flow(jsonb) from public,anon,authenticated;
grant execute on function atempo_private.review_flow(jsonb) to authenticated;

create or replace function public.atempo_act(payload jsonb) returns jsonb language plpgsql volatile security invoker
set search_path='' as $$
begin
  perform atempo_private.check_access();
  case payload->>'type'
    when 'professional' then return atempo_private.save_professional(payload);
    when 'document','documentView','documentReview' then return atempo_private.review_flow(payload);
    when 'verify' then raise exception 'Usa la bandeja de revisión documental.';
    else return atempo_private.mutate(payload);
  end case;
end;
$$;
notify pgrst,'reload schema';
commit;
