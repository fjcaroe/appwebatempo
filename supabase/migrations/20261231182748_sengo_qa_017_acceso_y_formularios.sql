-- Después de 016. No cambia cuentas, sesiones ni reservas existentes.
begin;
set local lock_timeout='5s';

-- La pasarela de Auth verifica la firma. Cada RPC del piloto vuelve a verificar
-- la vigencia y el vínculo de la sesión, incluso tras renovar el token.
create or replace function atempo_private.check_access() returns void
language plpgsql stable security definer set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  claims jsonb:=auth.jwt();
  stamp timestamptz:=statement_timestamp();
  holder uuid;
  sid uuid;
begin
  holder:=auth.uid();
  if holder is null or claims->>'sub' is distinct from holder::text
    or claims->>'role' is distinct from 'authenticated'
    or coalesce(claims->>'is_anonymous','false')<>'false'
    or jsonb_typeof(claims->'exp') is distinct from 'number'
    or (claims->>'exp')::numeric<=extract(epoch from stamp) then
    raise sqlstate 'PT401' using message='Sesión terminada.';
  end if;
  sid:=(claims->>'session_id')::uuid;
  if sid is null or not exists(
    select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=holder and s.id=sid
      and u.is_anonymous is not true and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=stamp)
      and s.created_at>stamp-interval '168 hours' and s.created_at<=stamp
      and (s.not_after is null or s.not_after>stamp)
      and coalesce(u.raw_app_meta_data->>'atempo_generation','')=
          coalesce(claims->'app_metadata'->>'atempo_generation','')
  ) then raise sqlstate 'PT401' using message='Sesión terminada.'; end if;
exception when invalid_text_representation then
  raise sqlstate 'PT401' using message='Sesión terminada.';
end;
$$;
-- Desde 008 el estado y las acciones ya no necesitan que el usuario pueda
-- invocar la función interna por separado.
revoke all on function atempo_private.check_access() from public,anon,authenticated,service_role;

-- Completa las operaciones anteriores a la validación estricta del mural.
-- Los importes, plazos, permisos y formatos específicos siguen en cada operación.
create function atempo_private.validate_action_input(payload jsonb) returns void
language plpgsql immutable security invoker set search_path=pg_catalog as $$
declare
  op text:=payload->>'type';
  allowed text[];
begin
  if jsonb_typeof(payload) is distinct from 'object' or jsonb_typeof(payload->'type') is distinct from 'string'
     or octet_length(payload::text)>410000 then
    raise sqlstate 'PT400' using message='Solicitud no válida.';
  end if;
  allowed:=case
    when op='register' then array['type','name','birth','role','phone','email','contactEmail']
    when op='book' then array['type','date','time','areaId','serviceId','price','card']
    when op in ('accept','cancel','complete','documentView') then array['type','id']
    when op='document' then array['type','sample','image']
    when op='documentReview' then array['type','id','decision','reason']
    when op='rate' then array['type','id','rating','comment']
    when op='read' then array['type']
    when op='payout' then array['type','ids']
    when op='service' then array['type','id','name','price','active']
    when op='area' then array['type','id','name','active']
    when op='fee' then array['type','fee']
  end;
  if (allowed is not null and payload-allowed<>'{}'::jsonb)
     or exists(select 1 from jsonb_each(payload) f where f.key in
       ('id','serviceId','areaId','postId','date','time','card','name','birth','role','phone',
        'email','contactEmail','decision','reason','comment') and jsonb_typeof(f.value)<>'string') then
    raise sqlstate 'PT400' using message='Revisa los campos de la solicitud.';
  end if;
  if op='payout' and jsonb_typeof(payload->'ids')='array' then
    if exists(select 1 from jsonb_array_elements(payload->'ids') item where jsonb_typeof(item)<>'string') then
      raise sqlstate 'PT400' using message='Revisa los identificadores de las reservas.';
    end if;
  end if;
  if op='rate' and translate(payload->>'comment',E'\r\n\t','') ~ '[<>[:cntrl:]]' then
    raise sqlstate 'PT400' using message='Escribe el comentario sin etiquetas ni caracteres de control.';
  end if;
end;
$$;
revoke all on function atempo_private.validate_action_input(jsonb) from public,anon,authenticated,service_role;

do $install$
declare
  src text:=pg_get_functiondef('public.atempo_act(jsonb)'::regprocedure);
  marker text:=$m$perform atempo_private.guard_request('action');$m$;
begin
  -- PostgreSQL resuelve las columnas de PL/pgSQL en la primera llamada.
  -- Comprobar el esquema de Auth antes del commit, sin leer cuentas.
  perform u.is_anonymous,u.deleted_at,u.banned_until,u.raw_app_meta_data,s.id,s.created_at,s.not_after
    from auth.users u join auth.sessions s on s.user_id=u.id where false;
  if cardinality(string_to_array(src,marker))<>2 or strpos(src,'validate_action_input')>0 then
    raise exception 'Revisa la versión de la RPC de acciones antes de instalar 017.';
  end if;
  execute replace(src,marker,marker||$m$
  perform atempo_private.validate_action_input(payload);$m$);

  -- Al evaluar una solicitud aún sin asignar, el prestador solo necesita
  -- los importes de la operación. El medio de pago pertenece al cliente.
  src:=pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker:=$m$to_jsonb(v)-'review_id'$m$;
  if cardinality(string_to_array(src,marker))<>2 then
    raise exception 'Revisa la proyección de reservas antes de instalar 017.';
  end if;
  execute replace(src,marker,marker||$m$-case when me.role='provider' and v.status='pending'
      then array['card'] else array[]::text[] end$m$);
end;
$install$;
notify pgrst,'reload schema';
commit;
