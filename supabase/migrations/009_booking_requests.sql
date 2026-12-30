-- Sengo QA · después de 008. Una confirmación repetida debe devolver la misma reserva.
-- Esta relación no acredita un cobro de dinero ni contiene datos de tarjetas.
begin;
set local lock_timeout='5s';

create table atempo_private.booking_requests (
  id uuid primary key,
  booking_id text not null unique references atempo_private.bookings(id) on delete cascade
);
alter table atempo_private.booking_requests enable row level security;
revoke all on atempo_private.booking_requests from public,anon,authenticated;

create function public.atempo_book_once(request_id uuid,role_in text,payload jsonb)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  me profiles%rowtype;
  b bookings%rowtype;
  result jsonb;
begin
  if request_id is null or substr(request_id::text,15,1)<>'4'
    or (role_in is not null and role_in<>'client') or payload->>'type' is distinct from 'book'
    or payload - array['type','serviceId','areaId','date','time','price','card'] <> '{}'::jsonb
    then raise sqlstate 'PT400' using message='Solicitud de reserva no válida.'; end if;
  me:=audit_actor(role_in);
  if me.role<>'client' then raise sqlstate 'PT403' using message='Se requiere un perfil de cliente.'; end if;
  perform pg_advisory_xact_lock(752009,hashtext(request_id::text));
  select booking.* into b from booking_requests r join bookings booking on booking.id=r.booking_id
    where r.id=request_id;
  if found then
    if b."clientId" is distinct from me.id or
      jsonb_build_object('type','book','date',b.date,'time',b.time,'serviceId',b."serviceId",
        'areaId',b."areaId",'price',b.price,'card',b.card) is distinct from payload then
      raise exception 'Esta solicitud ya fue utilizada. Revisa Mis reservas.';
    end if;
    return jsonb_build_object('id',b.id,'state',case when role_in is null then public.atempo_state()
       else public.atempo_as(role_in,null) end,'replayed',true);
  end if;
  result:=case when role_in is null then public.atempo_act(payload)
    else public.atempo_as(role_in,payload) end;
  insert into booking_requests(id,booking_id) values(request_id,result->>'id');
  return result;
end;
$$;
revoke all on function public.atempo_book_once(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.atempo_book_once(uuid,text,jsonb) to authenticated;

-- Al ir desde Operación a Actividad, AT-123 no debe incluir AT-1234.
do $migration$
declare
  src text:=pg_get_functiondef('public.atempo_activity(text,integer,text,text,text,bigint)'::regprocedure);
  old_filter text:=$before$needle='' or strpos(lower(handle),needle)>0 or strpos(short_visit,needle)>0
      or strpos(lower(booking_ref),needle)>0$before$;
begin
  if strpos(src,old_filter)=0 then raise exception 'Revisar la versión de atempo_activity.'; end if;
  execute replace(src,old_filter,$after$case when needle ~ '^at-[0-9]{1,18}$' then lower(booking_ref)=needle
    else needle='' or strpos(lower(handle),needle)>0 or strpos(short_visit,needle)>0
      or strpos(lower(booking_ref),needle)>0 end$after$);

  -- Son señales de la pantalla del simulador. Nunca acreditan un pago.
  src:=pg_get_functiondef('public.atempo_track(text,text,uuid,jsonb)'::regprocedure);
  old_filter:=$before$'checkout','receipt'$before$;
  if strpos(src,old_filter)=0 then raise exception 'Revisar la versión de atempo_track.'; end if;
  execute replace(src,old_filter,$after$'checkout','receipt','paymentPending','paymentRejected','paymentRetry'$after$);
end;
$migration$;
notify pgrst,'reload schema';
commit;
