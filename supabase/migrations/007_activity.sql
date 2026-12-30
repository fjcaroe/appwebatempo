-- Sengo. Aplicar después de 006. No se importan datos históricos.
begin;
set local lock_timeout='5s';

create table atempo_private.activity_log (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null default clock_timestamp(),
  source text not null check (source in ('demo','pilot')),
  visit uuid not null,
  account_id uuid,
  profile_id uuid,
  actor_role text not null check (actor_role in ('client','provider','admin')),
  kind text not null check (kind in ('view','interaction','action')),
  event_name text not null,
  page text,
  booking_ref text check (booking_ref ~ '^AT-[0-9]{1,18}$'),
  check ((source='demo' and account_id is null and profile_id is null and booking_ref is null)
      or (source='pilot' and account_id is not null and profile_id is not null))
);
alter table atempo_private.activity_log enable row level security;
revoke all on atempo_private.activity_log from public, anon, authenticated;
revoke all on sequence atempo_private.activity_log_id_seq from public, anon, authenticated;
create index activity_time on atempo_private.activity_log(happened_at);
create index activity_visit on atempo_private.activity_log(visit,happened_at);
create index activity_source on atempo_private.activity_log(source,happened_at);
create index activity_owner on atempo_private.activity_log(account_id,id desc);

-- La sesión de Auth se representa mediante un código derivado, sin guardar JWT ni cookies.
create function atempo_private.audit_visit() returns uuid language sql stable
set search_path=pg_catalog as $$
  select md5('sengo-activity/'||auth.uid()::text||'/'||coalesce(auth.jwt()->>'session_id',''))::uuid
$$;
revoke all on function atempo_private.audit_visit() from public,anon,authenticated;

create function atempo_private.trim_activity() returns trigger language plpgsql
security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
begin
  delete from activity_log where id in (
    select id from activity_log where happened_at < now()-interval '90 days' order by happened_at limit 1000
  );
  return null;
end;
$$;
revoke all on function atempo_private.trim_activity() from public,anon,authenticated;
create trigger activity_retention after insert on atempo_private.activity_log
  for each statement execute function atempo_private.trim_activity();

-- El servidor valida el perfil seleccionado en cada lectura o señal de interfaz.
create function atempo_private.audit_actor(wanted text) returns atempo_private.profiles
language plpgsql stable security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
declare me profiles%rowtype;
begin
  perform atempo_private.check_access();
  select p.* into me from profiles p join profiles owner on owner.id=p.account_id
    where owner.id=auth.uid() and
      ((wanted is null and p.id=owner.id) or
       (p.role=wanted and (p.id=owner.id or owner.qa_switch)));
  if not found then raise sqlstate 'PT403' using message='Perfil no autorizado.'; end if;
  return me;
end;
$$;
revoke all on function atempo_private.audit_actor(text) from public,anon,authenticated;

-- La entrada del navegador solo acepta códigos enumerados. Una demo no puede
-- vincular una cuenta ni dar por confirmada una operación del piloto.
create function public.atempo_track(source_in text, role_in text, visit_in uuid, events_in jsonb)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  me profiles%rowtype;
  v uuid;
  item jsonb;
  k text;
  e text;
  p text;
  n integer;
begin
  if source_in is null or source_in not in ('demo','pilot')
     or role_in is null or role_in not in ('client','provider','admin')
     or visit_in is null or substr(visit_in::text,15,1)<>'4'
     or jsonb_typeof(events_in) is distinct from 'array' or octet_length(events_in::text)>4096 then
    raise sqlstate 'PT400' using message='Formato inválido.';
  end if;
  n:=jsonb_array_length(events_in);
  if n not between 1 and 12 then raise sqlstate 'PT400' using message='Cantidad inválida.'; end if;
  if source_in='pilot' then
    me:=audit_actor(role_in);
    v:=audit_visit();
  else
    if auth.uid() is not null then raise sqlstate 'PT403' using message='Usa la demo sin sesión.'; end if;
    v:=visit_in;
  end if;
  for item in select value from jsonb_array_elements(events_in) loop
    k:=item->>'kind'; e:=item->>'event'; p:=item->>'page';
    if (jsonb_typeof(item)='object' and item - array['kind','event','page']='{}'::jsonb
        and ((role_in='client' and p in ('reservar','reservas'))
         or (role_in='provider' and (p in ('bandeja','agenda','ingresos') or (source_in='pilot' and p in ('perfil','documentos'))))
         or (role_in='admin' and (p in ('resumen','personas','configuracion') or (source_in='pilot' and p in ('operacion','revision','actividad')))))
        and ((k='view' and e='view')
         or (k='interaction' and e in ('help','notices','checkout','receipt','detail','request','contact','calendar',
           'exportWeek','exportOperations','example','switch','login','logout','profile','reset'))
         or (source_in='demo' and k='action' and e in ('professional','register','book','cancel','replace','complete','rate',
           'read','fee','service','area','payout','document','documentView','documentReview','accept','verify','reset')))) is not true
    then raise sqlstate 'PT400' using message='Evento inválido.'; end if;
  end loop;
  perform pg_advisory_xact_lock(751003,case when source_in='demo' then 1 else 2 end);
  if (select count(*) from activity_log where source=source_in and happened_at>now()-interval '1 minute')+n>3000
     or (select count(*) from activity_log where visit=v and happened_at>now()-interval '1 minute')+n>150
  then raise sqlstate 'PT429' using message='Demasiados eventos.'; end if;
  insert into activity_log(source,visit,account_id,profile_id,actor_role,kind,event_name,page)
    select source_in,v,me.account_id,me.id,role_in,x->>'kind',x->>'event',x->>'page'
    from jsonb_array_elements(events_in) with ordinality as events(x,seq) order by seq;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.atempo_track(text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.atempo_track(text,text,uuid,jsonb) to anon,authenticated;

-- Misma validación y despacho de 004/006. El evento comparte la transacción
-- con la acción de negocio. No se almacena el cuerpo ni la respuesta.
create or replace function public.atempo_act(payload jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  op text:=payload->>'type';
  result jsonb;
  me profiles%rowtype;
  ref text;
begin
  perform atempo_private.check_access();
  case op
    when 'professional' then result:=atempo_private.save_professional(payload);
    when 'document','documentView','documentReview' then result:=atempo_private.review_flow(payload);
    when 'verify' then raise exception 'Usa la bandeja de revisión documental.';
    else result:=atempo_private.mutate(payload);
  end case;
  select * into strict me from profiles where id=atempo_private.active_profile() and account_id=auth.uid();
  if op='book' then ref:=result->>'id';
  elsif op in ('accept','cancel','complete','rate') then ref:=payload->>'id'; end if;
  if op='cancel' and me.role='provider' and exists(
    select 1 from bookings b where b.id=ref and b.status='pending'
  ) then op:='replace'; end if;
  insert into activity_log(source,visit,account_id,profile_id,actor_role,kind,event_name,booking_ref)
    values('pilot',audit_visit(),me.account_id,me.id,me.role,'action',op,
      case when ref ~ '^AT-[0-9]{1,18}$' then ref end);
  return result;
end;
$$;
revoke all on function public.atempo_act(jsonb) from public,anon,authenticated;
grant execute on function public.atempo_act(jsonb) to authenticated;
-- El único despachador de escrituras es ahora la función auditada.
revoke execute on function atempo_private.mutate(jsonb),atempo_private.save_professional(jsonb),
  atempo_private.review_flow(jsonb) from public,anon,authenticated;

create function public.atempo_activity(role_in text,days_in integer,source_in text,query_in text,kind_in text,cursor_in bigint)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,atempo_private,pg_temp set timezone='UTC' as $$
declare
  me profiles%rowtype;
  needle text:=lower(trim(query_in));
  result jsonb;
begin
  me:=audit_actor(role_in);
  if me.role is distinct from 'admin' then raise sqlstate 'PT403' using message='Solo administración.'; end if;
  if (days_in in (1,7,30,90) and source_in in ('all','pilot','demo') and length(query_in)<=64
      and kind_in in ('all','view','interaction','action') and (cursor_in is null or cursor_in>0)) is not true
  then raise sqlstate 'PT400' using message='Filtro inválido.'; end if;
  with base as (
    select l.id,l.happened_at,l.source,l.actor_role,l.kind,l.event_name,l.page,l.booking_ref,l.account_id,
      left(replace(l.visit::text,'-',''),12) as short_visit,
      case when l.source='pilot' then coalesce(w.handle,'cuenta-'||left(l.account_id::text,8)) end as handle
    from activity_log l left join web_accounts w on w.account_id=l.account_id
    where l.happened_at>=now()-days_in*interval '24 hours'
      and (source_in='all' or l.source=source_in) and (kind_in='all' or l.kind=kind_in)
  ), filtered as materialized (
    select * from base where needle='' or strpos(lower(handle),needle)>0 or strpos(short_visit,needle)>0
      or strpos(lower(booking_ref),needle)>0
  ), chunk as (
    select * from filtered where cursor_in is null or id<cursor_in order by id desc limit 51
  ), visible as (select * from chunk order by id desc limit 50)
  select jsonb_build_object(
    'summary',(select jsonb_build_object('visits',count(distinct (source,short_visit)),
      'demoVisits',count(distinct short_visit) filter(where source='demo'),
      'accounts',count(distinct account_id),'actions',count(*) filter(where kind='action')) from filtered),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'at',happened_at,'source',source,'alias',handle,
      'visit',short_visit,'role',actor_role,'kind',kind,'event',event_name,'page',page,'reference',booking_ref)
      order by id desc) from visible),'[]'::jsonb),
    'next',case when (select count(*) from chunk)>50 then (select min(id) from visible) end
  ) into result;
  return result;
end;
$$;
revoke all on function public.atempo_activity(text,integer,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.atempo_activity(text,integer,text,text,text,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
