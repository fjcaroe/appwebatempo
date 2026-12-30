-- Sengo QA · después de 013. El precio acordado pertenece a la oferta
-- y a su reserva. El servicio compartido solo muestra la tarifa pública.
begin;
set local lock_timeout='5s';

do $migration$
declare
  src text;
  marker text;
begin
  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker:=$m$to_jsonb(s)||jsonb_build_object('name',p.title)$m$;
  if cardinality(string_to_array(src,marker))<>2 then raise exception 'Revisa los servicios del mural en snapshot.'; end if;
  execute replace(src,marker,$m$to_jsonb(s)||jsonb_build_object('name',p.title,
          'price',(select board_base from settings where id=1))$m$);

  src:=pg_get_functiondef('atempo_private.board_change(jsonb)'::regprocedure);
  marker:=$m$values(service_key,service_key,o.amount,false)$m$;
  if cardinality(string_to_array(src,marker))<>2 then raise exception 'Revisa el alta de servicios del mural.'; end if;
  src:=replace(src,marker,$m$values(service_key,service_key,(select board_base from settings where id=1),false)$m$);

  marker:=$m$select board_base into strict minimum from settings for share;$m$;
  if cardinality(string_to_array(src,marker))<>2 then raise exception 'Revisa la tarifa pública del mural.'; end if;
  src:=replace(src,marker,'');
  marker:=$m$o.client_id:=me.id;$m$;
  if cardinality(string_to_array(src,marker))<>2 then raise exception 'Revisa las ofertas del mural.'; end if;
  -- El bloqueo del aviso de 011 solo protege un aviso. El del cliente
  -- serializa también ofertas simultáneas a avisos diferentes. Mantenemos
  -- el bloqueo de settings hasta insertar, igual que el trigger de 013.
  execute replace(src,marker,marker||$m$
        perform 1 from profiles where id=me.id for no key update;
        select board_base into strict minimum from settings where id=1 for share;
        -- Igual que en 013, el límite exacto de anticipación es válido.
        -- Retirar antes de contar evita que, al reducir el plazo, revivan
        -- solicitudes anteriores junto con las que las sustituyeron.
        update board_offers f set status='withdrawn'
          where f.client_id=me.id and f.status in ('pending','accepted')
            and (f.work_day+f.start_hour::time<=local_now or
              f.work_day+f.start_hour::time<date_trunc('minute',local_now)
                +(select make_interval(mins=>lead_minutes) from settings where id=1));$m$);
end;
$migration$;
notify pgrst,'reload schema';
commit;
