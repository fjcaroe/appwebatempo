-- Sengo · prueba independiente, después de 004_documents.sql y 005_availability.sql.
-- Ejecutar completa como propietario en QA. Cinco cuentas sintéticas, sin documentos reales.
-- El JPEG es un píxel gris con un comentario de prueba. Todo se revierte al terminar.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $fixture$
declare
  person uuid;
  k text;
begin
  foreach k in array array['owner','other','client','admin','reviewer'] loop
    person := gen_random_uuid();
    perform set_config('sengo_documents.'||k,person::text,true);
    insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
      values(person,'authenticated','authenticated',person::text||'@example.test',now(),now(),now());
    insert into atempo_private.profiles(id,role,name,phone,birth,verified)
      values(person,case when k in ('owner','other') then 'provider'
          when k='client' then 'client' else 'admin' end,
        'Prueba '||k,'+56900000001','1980-01-01',k not in ('owner','other'));
  end loop;
end;
$fixture$;

set local role authenticated;
do $flow$
declare
  owner_id text := current_setting('sengo_documents.owner');
  other_id text := current_setting('sengo_documents.other');
  client_id text := current_setting('sengo_documents.client');
  admin_id text := current_setting('sengo_documents.admin');
  second_admin text := current_setting('sengo_documents.reviewer');
  jpg bytea := decode(
    'ffd8ffe000104a46494600010100000100010000' ||
    'fffe0082'||repeat('41',128) ||
    'ffdb004300'||repeat('01',64) ||
    'ffc0000b080001000101011100' ||
    'ffc400260001'||repeat('00',16)||'1001'||repeat('00',16) ||
    'ffda0008010100003f003fffd9','hex');
  img text := 'data:image/jpeg;base64,' || translate(encode(jpg,'base64'),E'\r\n','');
  upload jsonb := jsonb_build_object('type','document','sample',true,'image',img);
  view_doc jsonb;
  decide jsonb;
  msg text := 'Vuelve a enviar una muestra más nítida.';
  first_id text;
  final_id text;
  res jsonb;
  item jsonb;
  action jsonb;
  who text;
begin
  if has_table_privilege(current_user,'atempo_private.documents','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege(current_user,'atempo_private.document_views','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege('anon','public.atempo_act(jsonb)','EXECUTE')
    or has_function_privilege('anon','atempo_private.review_flow(jsonb)','EXECUTE')
    or has_function_privilege(current_user,'atempo_private.documents_state()','EXECUTE') then
    raise exception 'Acceso documental directo sin autorización.';
  end if;
  perform set_config('request.jwt.claim.sub',owner_id,true);
  foreach action in array array[upload - 'sample',upload||'{"sample":false}'::jsonb,
      upload||'{"image":"data:image/png;base64,AA=="}'::jsonb,
      upload||'{"image":"data:image/jpeg;base64,AA=="}'::jsonb] loop
    begin
      perform public.atempo_act(action);
      raise exception using errcode='P0099',message='Se aceptó una muestra inválida o sin confirmación.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  res := public.atempo_act(upload);
  item := res#>'{state,documents,0}';
  first_id := item->>'id';
  if first_id is null or item->>'userId' is distinct from owner_id
      or item->>'status' is distinct from 'pending' or item->>'submittedAt' is null
      or item->>'reviewedAt' is not null or item->>'reviewerId' is not null
      or res ? 'image' or item ? 'image' or position(img in res::text)>0 then
    raise exception 'La carga no dejó metadatos pendientes privados.';
  end if;
  perform set_config('sengo_documents.first_id',first_id,true);
  view_doc := jsonb_build_object('type','documentView','id',first_id);
  decide := jsonb_build_object('type','documentReview','id',first_id,'decision','approved');

  foreach who in array array[owner_id,client_id,other_id] loop
    perform set_config('request.jwt.claim.sub',who,true);
    if who<>owner_id and public.atempo_state()->'documents' is distinct from '[]'::jsonb then
      raise exception 'Otra cuenta vio el expediente del prestador.';
    end if;
    foreach action in array array[view_doc,decide] loop
      begin
        perform public.atempo_act(action);
        raise exception using errcode='P0099',message='Lectura o revisión fuera de administración.';
      exception when sqlstate 'P0001' then null; end;
    end loop;
    if who in (owner_id,client_id) then
      begin
        perform public.atempo_act(upload);
        raise exception using errcode='P0099',message='Carga desde cliente o duplicado pendiente permitido.';
      exception when sqlstate 'P0001' then null; end;
    end if;
  end loop;

  perform set_config('request.jwt.claim.sub',admin_id,true);
  res := public.atempo_state();
  select j into item from jsonb_array_elements(res->'documents') j where j->>'id'=first_id;
  if item is null or item ? 'image' or position(img in res::text)>0 then
    raise exception 'La bandeja no aisló los metadatos de la imagen.';
  end if;
  begin
    perform public.atempo_act(decide);
    raise exception using errcode='P0099',message='Se permitió decidir sin abrir el archivo.';
  exception when sqlstate 'P0001' then null; end;
  res := public.atempo_act(view_doc);
  if res->>'image' is distinct from img or position(img in (res->'state')::text)>0 then
    raise exception 'La vista individual no devolvió la muestra exclusivamente al revisor.';
  end if;
  perform set_config('request.jwt.claim.sub',second_admin,true);
  begin
    perform public.atempo_act(decide);
    raise exception using errcode='P0099',message='Se usó una consulta de otro revisor.';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('request.jwt.claim.sub',admin_id,true);
  begin
    perform public.atempo_act(decide||'{"decision":"rejected","reason":"no"}'::jsonb);
    raise exception using errcode='P0099',message='El rechazo no exigió un motivo descriptivo.';
  exception when sqlstate 'P0001' then null; end;
  res := public.atempo_act(decide||jsonb_build_object('decision','rejected','reason',msg));
  select j into item from jsonb_array_elements(res#>'{state,documents}') j where j->>'id'=first_id;
  if item->>'status' is distinct from 'rejected' or item->>'reviewerId' is distinct from admin_id
      or item->>'reviewedAt' is null or item->>'reason' is distinct from msg or res ? 'image' then
    raise exception 'El rechazo no quedó correctamente registrado.';
  end if;
  begin
    perform public.atempo_act(view_doc);
    raise exception using errcode='P0099',message='La muestra rechazada sigue accesible.';
  exception when sqlstate 'P0001' then null; end;

  perform set_config('request.jwt.claim.sub',owner_id,true);
  res := public.atempo_state();
  item := res#>'{documents,0}';
  if item->>'reviewerId' is not null or item->>'reason' is distinct from msg
     or res#>>'{users,0,verified}' is distinct from 'false' then
    raise exception 'La respuesta al prestador filtró al revisor o habilitó una cuenta rechazada.';
  end if;
  res := public.atempo_act(upload);
  final_id := res#>>'{state,documents,0,id}';
  if final_id is null or final_id=first_id or jsonb_array_length(res#>'{state,documents}')<>1
     or res#>>'{state,documents,0,status}' is distinct from 'pending' then
    raise exception 'El reenvío no generó un nuevo expediente pendiente.';
  end if;
  perform set_config('sengo_documents.final_id',final_id,true);
  view_doc := view_doc||jsonb_build_object('id',final_id);
  decide := decide||jsonb_build_object('id',final_id);
  perform set_config('request.jwt.claim.sub',admin_id,true);
  begin
    perform public.atempo_act(decide);
    raise exception using errcode='P0099',message='La visualización anterior sirvió para otra versión.';
  exception when sqlstate 'P0001' then null; end;
  perform public.atempo_act(view_doc);
  res := public.atempo_act(decide);
  select j into item from jsonb_array_elements(res#>'{state,documents}') j where j->>'userId'=owner_id;
  if item->>'id' is distinct from final_id or item->>'status' is distinct from 'approved'
     or item->>'reviewerId' is distinct from admin_id or item->>'reason' is distinct from ''
     or item->>'reviewedAt' is null or position(img in res::text)>0 then
    raise exception 'La aprobación no dejó los metadatos esperados.';
  end if;
  foreach action in array array[view_doc,decide] loop
    begin
      perform public.atempo_act(action);
      raise exception using errcode='P0099',message='Se reabrió o volvió a decidir un expediente finalizado.';
    exception when sqlstate 'P0001' then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',owner_id,true);
  res := public.atempo_state();
  if res#>>'{users,0,verified}' is distinct from 'true'
      or res#>>'{documents,0,status}' is distinct from 'approved'
      or res#>>'{documents,0,reviewerId}' is not null then
    raise exception 'La cuenta aprobada no quedó habilitada.';
  end if;
  begin
    perform public.atempo_act(upload);
    raise exception using errcode='P0099',message='Un prestador aprobado pudo reemplazar su expediente.';
  exception when sqlstate 'P0001' then null; end;
end;
$flow$;

reset role;
do $storage$
declare
  owner_id uuid := current_setting('sengo_documents.owner')::uuid;
  admin_id uuid := current_setting('sengo_documents.admin')::uuid;
  first_id uuid := current_setting('sengo_documents.first_id')::uuid;
  final_id uuid := current_setting('sengo_documents.final_id')::uuid;
begin
  if (select count(*) from atempo_private.documents d where d.owner=owner_id)<>2
    or (select count(*) from atempo_private.documents d join atempo_private.document_views v
      on v.document_id=d.id and v.reviewer=admin_id
      where d.owner=owner_id and d.reviewer=admin_id and d.image is null
        and d.reviewed_at is not null and v.viewed_at is not null
        and ((d.id=first_id and d.status='rejected') or (d.id=final_id and d.status='approved')))<>2 then
    raise exception 'El histórico perdió trazabilidad o conservó imágenes tras la decisión.';
  end if;
end;
$storage$;
select 'Sengo QA · revisión privada, rechazo, reenvío, aprobación y retiro de imágenes correctos' as resultado;
rollback;
