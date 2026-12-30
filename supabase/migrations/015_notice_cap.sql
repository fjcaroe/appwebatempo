-- Límite proporcional configurable al reservar. Las solicitudes que nunca
-- recibieron prestador admiten devolución incluso una vez vencida la hora.
begin;
set local lock_timeout='5s';
alter table atempo_private.settings add column notice_cap smallint not null default 50
  check(notice_cap between 0 and 99);

do $apply$
declare
  src text;
  marker text;
begin
  src:=pg_get_functiondef('atempo_private.enforce_booking_rules()'::regprocedure);
  marker:=$m$if new.status='cancelled' and new."cancelledBy"=old."clientId" then$m$;
  if strpos(src,marker)=0 or cardinality(string_to_array(src,'remaining/2'))<>3 then
    raise exception 'Revisa el control de plazos de 013.';
  end if;
  src:=replace(src,'remaining/2','remaining*cfg.notice_cap/100');
  src:=replace(src,$m$-- División entera para que incluso una reserva cercana disponga de
    -- al menos la mitad del tiempo inicial para cancelar.$m$,
    '-- Redondear hacia abajo el aviso máximo, expresado en minutos.');
  src:=replace(src,$m$-- Una solicitud pendiente, también al buscar reemplazo, puede
      -- cancelarse hasta el inicio aunque haya pasado el plazo original.
      cutoff:=case when old.status='pending' then old."date"+old."time"::time
                   else old."clientUntil"::timestamp end;$m$,
    $m$if old.status='pending' then return new; end if;
      cutoff:=old."clientUntil"::timestamp;$m$);
  if strpos(src,$m$if old.status='pending' then return new;$m$)=0 then raise exception 'Revisa cancelación pendiente.'; end if;
  execute src;

  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker:=$m$'rules',(select jsonb_build_object('lead',lead_minutes$m$;
  if strpos(src,marker)=0 then raise exception 'Faltan reglas de 013.'; end if;
  execute replace(src,marker,$m$'noticeCap',(select notice_cap from settings where id=1),
    $m$||marker);

  src:=pg_get_functiondef('atempo_private.mutate(jsonb)'::regprocedure);
  marker:=$m$if payload-array['type','lead','client','provider']<>'{}'::jsonb or exists ($m$;
  if strpos(src,marker)=0 then raise exception 'Falta validación de plazos.'; end if;
  src:=replace(src,marker,$m$if payload ? 'noticeCap' and (jsonb_typeof(payload->'noticeCap') is distinct from 'number'
      or payload->>'noticeCap' !~ '^[0-9]{1,2}$') then
      raise exception 'El límite de aviso debe estar entre 0 y 99 %%.';
    end if;
    if payload-array['type','lead','client','provider','noticeCap']<>'{}'::jsonb or exists ($m$);
  marker:=$m$update settings set lead_minutes=$m$;
  if strpos(src,marker)=0 then raise exception 'Falta actualización de plazos.'; end if;
  execute replace(src,marker,$m$update settings set notice_cap=coalesce((payload->>'noticeCap')::int,notice_cap),lead_minutes=$m$);
end;
$apply$;
notify pgrst,'reload schema';
commit;
