-- Prueba de contrato para Supabase QA, después de 001_atempo.sql.
-- Ejecutar el archivo completo como propietario en el editor SQL. No usar en producción.
-- Los UUID, las identidades locales y los registros de prueba viven en esta transacción.
-- nextval() no se revierte: puede quedar un salto en los números AT- aunque no quede reserva.
-- No crea roles, no otorga permisos ni llama a Auth, a correos o a cobros externos.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '20s';

do $fixtures$
declare
  k text;
  person uuid;
begin
  foreach k in array array['client','other','provider','admin'] loop
    person := gen_random_uuid();
    perform set_config('atempo_test.' || k,person::text,true);
    insert into auth.users (id,aud,role,email,email_confirmed_at,created_at,updated_at)
    values (person,'authenticated','authenticated','atempo-qa-'||person||'@example.test',now(),now(),now());
    if k='admin' then
      insert into atempo_private.profiles(id,role,name,phone,birth,verified)
        values(person,'admin','Administración QA','+56900000004',date '1980-01-01',true);
    end if;
  end loop;
end;
$fixtures$;

-- Todas las llamadas a las RPC siguientes se hacen con permisos de authenticated.
set local role authenticated;
do $pilot$
declare
  client_id text := current_setting('atempo_test.client');
  other_id text := current_setting('atempo_test.other');
  provider_id text := current_setting('atempo_test.provider');
  admin_id text := current_setting('atempo_test.admin');
  profile jsonb := '{"type":"register","role":"client","name":"Cliente QA","birth":"1980-01-01","phone":"900000001"}';
  candidate jsonb;
  form jsonb;
  slot jsonb;
  response jsonb;
  s jsonb;
  item jsonb;
  code text;
  person text;
  k text;
begin
  if current_user <> 'authenticated' or
     has_function_privilege('anon','public.atempo_state()','EXECUTE') or
     has_function_privilege('anon','public.atempo_act(jsonb)','EXECUTE') then
    raise exception 'Privilegios de las funciones públicas incorrectos.';
  end if;
  foreach k in array array['profiles','settings','services','areas','bookings','notices'] loop
    if has_table_privilege(current_user, 'atempo_private.' || k, 'SELECT, INSERT, UPDATE, DELETE') then
      raise exception 'Hay acceso directo a la tabla %.', k;
    end if;
  end loop;

  -- Un JWT de prueba por persona. La RPC debe ignorar los campos de identidad enviados.
  foreach person in array array[client_id,other_id,provider_id] loop
    perform set_config('request.jwt.claim.sub',person,true);
    if public.atempo_state() is distinct from '{"actorId":null}'::jsonb then
      raise exception 'Una cuenta sin perfil recibió información del piloto.';
    end if;
    form := profile || jsonb_build_object('actorId',admin_id,'verified',true,'email','otra@example.test');
    if person=provider_id then
      form := form || '{"role":"provider","name":"Prestador QA","phone":"900000003"}'::jsonb;
      begin
        perform public.atempo_act(form || jsonb_build_object('birth',current_date-365));
        raise exception using errcode='P0099',message='Se inscribió un prestador menor de edad.';
      exception when sqlstate 'P0001' then null; end;
    end if;
    begin
      perform public.atempo_act(form || '{"role":"admin"}'::jsonb);
      raise exception using errcode='P0099',message='Se aceptó el alta pública de un administrador.';
    exception when sqlstate 'P0001' then null; end;
    response := public.atempo_act(form);
    s := response->'state';
    if response->>'id' is distinct from person or s->>'actorId' is distinct from person
       or s#>>'{users,0,role}' is distinct from form->>'role'
       or s#>>'{users,0,email}' is distinct from ('atempo-qa-'||person||'@example.test')
       or jsonb_array_length(s->'users') is distinct from 1 then
      raise exception 'El alta no respeta la identidad y el rol de la sesión.';
    end if;
  end loop;

  if s#>'{users,0,verified}' is distinct from 'false'::jsonb then
    raise exception 'El prestador pudo aprobarse al registrarse.';
  end if;
  perform set_config('request.jwt.claim.sub',client_id,true);
  s := public.atempo_state();
  select j into item from jsonb_array_elements(s->'services') j
    where j->>'id'='s1' and (j->>'active')::boolean;
  if item is null or not exists(select 1 from jsonb_array_elements(s->'areas') a
       where a->>'id'='area1' and (a->>'active')::boolean) then
    raise exception 'Se requiere el catálogo inicial activo de la migración.';
  end if;
  slot := jsonb_build_object('type','book','serviceId','s1','areaId','area1',
    'price',item->'price','date',(s->>'today')::date+1,'time','10:00','card','credit','actorId',admin_id);
  for candidate in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('type','verify','userId',provider_id),
    jsonb_build_object('type','fee','fee',99,'actorId',admin_id),
    jsonb_build_object('type','reset'),
    slot || '{"price":0}'::jsonb
  )) loop
    begin
      perform public.atempo_act(candidate);
      raise exception using errcode='P0099',message='El cliente pudo alterar una regla protegida.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  response := public.atempo_act(slot);
  code := response->>'id';
  s := public.atempo_state();
  if code is null or not exists (select 1 from jsonb_array_elements(s->'bookings') b
       where b->>'id'=code and b->>'status'='pending' and b->>'clientId'=client_id
       and b->'price'=slot->'price' and (b->>'commission')::int=
         round((slot->>'price')::numeric*(s->>'fee')::int/100)) then
    raise exception 'No se guardó la solicitud con el titular, precio y comisión esperados.';
  end if;

  perform set_config('request.jwt.claim.sub',other_id,true);
  s := public.atempo_state();
  if s->'bookings' is distinct from '[]'::jsonb or jsonb_array_length(s->'users') is distinct from 1 then
    raise exception 'El segundo cliente vio datos de otra cuenta.';
  end if;
  begin
    perform public.atempo_act(jsonb_build_object('type','cancel','id',code,'actorId',client_id));
    raise exception using errcode='P0099',message='El segundo cliente pudo cancelar una reserva ajena.';
  exception when sqlstate 'P0001' then null; end;

  perform set_config('request.jwt.claim.sub',provider_id,true);
  if public.atempo_state()->'bookings' is distinct from '[]'::jsonb then
    raise exception 'La bandeja se expuso antes de la aprobación.';
  end if;
  begin
    perform public.atempo_act(jsonb_build_object('type','accept','id',code));
    raise exception using errcode='P0099',message='Se aceptó la reserva sin aprobación.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',admin_id,true);
  perform public.atempo_act(jsonb_build_object('type','verify','userId',provider_id));
  perform set_config('request.jwt.claim.sub',provider_id,true);
  s := public.atempo_state();
  if not exists (select 1 from jsonb_array_elements(s->'bookings') b
       where b->>'id'=code and b->>'clientId'='')
     or jsonb_array_length(s->'users') is distinct from 1 then
    raise exception 'Falta la reserva pendiente o se expusieron datos del cliente.';
  end if;
  s := public.atempo_act(jsonb_build_object('type','accept','id',code))->'state';
  if not exists (select 1 from jsonb_array_elements(s->'bookings') b where b->>'id'=code
       and b->>'providerId'=provider_id and b->>'status'='accepted')
     or not exists (select 1 from jsonb_array_elements(s->'users') u where u->>'id'=client_id
       and u->>'phone'='+56900000001' and u->>'email'='' and u->>'birth'='') then
    raise exception 'Asignación o datos de contacto incorrectos.';
  end if;
  foreach k in array array['accept','complete'] loop
    begin
      perform public.atempo_act(jsonb_build_object('type',k,'id',code));
      raise exception using errcode='P0099',message='Se admitió un segundo intento o la finalización anticipada.';
    exception when sqlstate 'P0001' then null; end;
  end loop;

  perform set_config('request.jwt.claim.sub',client_id,true);
  s := public.atempo_state();
  if not exists (select 1 from jsonb_array_elements(s->'notices') n where n->>'bookingId'=code
       and n->>'userId'=client_id and n->>'subject' like 'Reserva confirmada%' and n->>'read'='false') then
    raise exception 'No se notificó la confirmación al cliente.';
  end if;
  s := public.atempo_act('{"type":"read"}'::jsonb)->'state';
  if s#>>'{notices,0,read}' is distinct from 'true' then raise exception 'Falla al marcar el aviso.'; end if;
  perform public.atempo_act(jsonb_build_object('type','cancel','id',code));
  perform set_config('request.jwt.claim.sub',provider_id,true);
  s := public.atempo_state();
  if not exists (select 1 from jsonb_array_elements(s->'bookings') b
       where b->>'id'=code and b->>'status'='cancelled' and b->>'cancelledBy'=client_id)
     or not exists (select 1 from jsonb_array_elements(s->'notices') n where n->>'bookingId'=code
       and n->>'userId'=provider_id and n->>'subject' like 'Reserva cancelada%')
     or exists (select 1 from jsonb_array_elements(s->'users') u where u->>'id'=client_id
       and coalesce(u->>'phone','')<>'') then
    raise exception 'Falló el aviso de cancelación o la retirada del contacto.';
  end if;
  perform set_config('request.jwt.claim.sub',other_id,true);
  s := public.atempo_state();
  if s->'notices' is distinct from '[]'::jsonb or s->'bookings' is distinct from '[]'::jsonb then
    raise exception 'El segundo cliente recibió datos o avisos de otra reserva.';
  end if;
end;
$pilot$;

select 'Atempo QA · contrato, privacidad, reserva, avisos y cancelación correctos' as resultado;
rollback;
