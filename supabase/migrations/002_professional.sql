-- Atempo QA · 002 · Después de 001_atempo.sql. Ejecutar una vez como propietario.
-- La ficha es informativa. La asignación y los horarios de reserva se rigen por 001.
begin;
set local lock_timeout = '5s';

alter table atempo_private.profiles add column professional jsonb,
  add constraint provider_profile_only check (
    professional is null or (role='provider' and jsonb_typeof(professional)='object')
  );

-- Mantiene los filtros por usuario de 001. Una reserva cancelada por sí sola no
-- habilita la ficha. El teléfono sigue limitado a la reserva activa. La vista
-- administrativa conserva los datos anteriores y no descarga todas las fotos.
create or replace function atempo_private.snapshot() returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, atempo_private, pg_temp
set timezone = 'UTC' as $$
declare
  me profiles%rowtype;
  local_now timestamp := now() at time zone 'America/Santiago';
  result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para continuar.'; end if;
  select * into me from profiles where id=auth.uid();
  if not found then return jsonb_build_object('actorId',null); end if;

  with visible as (
    select b.* from bookings b
    where me.role='admin' or me.id in (b."clientId",b."providerId")
       or (me.role='provider' and me.verified and b.status='pending'
           and b."date" + b."time"::time > local_now)
  ), contacts as (
    select case when v."clientId"=me.id then v."providerId" else v."clientId" end as person,
           bool_or(v.status='accepted') as contactable,
           bool_or(v.status in ('accepted','completed')) as has_service
    from visible v where me.id in (v."clientId",v."providerId")
    group by 1
  ), people as (
    select case when p.id=me.id or me.role='admin' then
        jsonb_build_object('id',p.id,'role',p.role,'name',p.name,'verified',p.verified,
          'phone',p.phone,'email',coalesce(u.email,''),'birth',p.birth,'createdAt',p."createdAt")
      else jsonb_build_object('id',p.id,'role',p.role,'name',p.name,'verified',p.verified,
        'phone',case when c.contactable then p.phone else '' end,'email','','birth','','createdAt','')
      end || case when p.role='provider' and p.professional is not null
        and (p.id=me.id or (me.role='client' and c.has_service))
        then jsonb_build_object('professional',p.professional)
        else '{}'::jsonb end as person
    from profiles p left join contacts c on c.person=p.id
      left join auth.users u on u.id=p.id and (p.id=me.id or me.role='admin')
    where p.id=me.id or me.role='admin' or c.person is not null
  )
  select jsonb_build_object(
    'actorId',me.id,'today',local_now::date,'now',to_char(local_now,'HH24:MI'),
    'fee',(select fee from settings),
    'users',coalesce((select jsonb_agg(person order by person->>'name') from people),'[]'),
    'services',(select jsonb_agg(s order by s.id) from services s),
    'areas',(select jsonb_agg(a order by a.id) from areas a),
    'bookings',coalesce((select jsonb_agg((to_jsonb(v)-'review_id') ||
      case when me.role='provider' and v.status='pending' then jsonb_build_object('clientId','')
           else '{}'::jsonb end order by v."createdAt" desc) from visible v),'[]'),
    'notices',coalesce((select jsonb_agg(n order by n."createdAt" desc)
      from notices n where n."userId"=me.id),'[]'),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',r.review_id,
      'providerId',r."providerId",'rating',r.rating,'comment',r.comment,
      'completedAt',r."completedAt") order by r."completedAt" desc)
      from bookings r join contacts c on c.person=r."providerId"
      where me.role='client' and r.rating is not null),'[]')
  ) into result;
  return result;
end;
$$;

-- Esta acción tiene un límite propio para admitir la foto. El resto de acciones
-- conserva sus controles de tamaño y autorización en atempo_private.mutate.
create function atempo_private.save_professional(payload jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, atempo_private, pg_temp
set timezone = 'UTC' as $$
declare
  uid uuid := auth.uid();
  f jsonb := payload->'profile';
  required_keys text[] := array['title','bio','years','serviceIds','areaIds','days','start','end','photo'];
  heading text;
  about text;
  photo text;
  encoded text;
  jpeg bytea;
  n integer;
begin
  if uid is null then raise exception 'Inicia sesión para editar tu perfil.'; end if;
  perform 1 from profiles where id=uid and role='provider' for update;
  if not found then raise exception 'Solo los prestadores pueden editar su ficha.'; end if;
  if jsonb_typeof(payload) is distinct from 'object' or payload->>'type' is distinct from 'professional'
      or jsonb_typeof(f) is distinct from 'object' or octet_length(payload::text)>98304 then
    raise exception 'Revisa el formato y el tamaño de la ficha.';
  end if;
  if payload - array['type','profile'] <> '{}'::jsonb
      or not (f ?& required_keys) or f - required_keys <> '{}'::jsonb then
    raise exception 'Revisa los campos del perfil profesional.';
  end if;

  heading := btrim(regexp_replace(f->>'title','[[:space:]]+',' ','g'));
  about := btrim(f->>'bio', E' \t\r\n');
  if jsonb_typeof(f->'title') <> 'string' or length(heading) not between 3 and 80
     or heading ~ '[<>[:cntrl:]]' then
    raise exception 'Escribe un título de 3 a 80 caracteres.';
  end if;
  if jsonb_typeof(f->'bio') <> 'string' or length(about) not between 20 and 600
     or translate(about,E'\r\n','') ~ '[<>[:cntrl:]]' then
    raise exception 'Escribe una presentación de 20 a 600 caracteres, sin etiquetas.';
  end if;
  if jsonb_typeof(f->'years') <> 'number' or (f->>'years') !~ '^([0-9]|[1-6][0-9]|70)$' then
    raise exception 'Los años de experiencia deben ser un número entero entre 0 y 70.';
  end if;
  if jsonb_typeof(f->'start') <> 'string' or jsonb_typeof(f->'end') <> 'string'
     or (f->>'start') !~ '^(0[89]|1[0-9]):00$' or (f->>'end') !~ '^(09|1[0-9]|20):00$'
     or (f->>'start') >= (f->>'end') then
    raise exception 'Elige un horario válido entre las 08:00 y las 20:00.';
  end if;
  if jsonb_typeof(f->'days') <> 'array' or jsonb_typeof(f->'serviceIds') <> 'array'
     or jsonb_typeof(f->'areaIds') <> 'array' then
    raise exception 'Indica los días, servicios y comunas de tu ficha.';
  end if;
  if jsonb_array_length(f->'days') not between 1 and 7
     or jsonb_array_length(f->'serviceIds') not between 1 and 150
     or jsonb_array_length(f->'areaIds') not between 1 and 150 then
    raise exception 'Elige al menos un día, un servicio y una comuna.';
  end if;
  select count(distinct d) into n from jsonb_array_elements(f->'days') t(d)
    where jsonb_typeof(d)='number' and d::text ~ '^[1-7]$';
  if n <> jsonb_array_length(f->'days') then
    raise exception 'Revisa los días seleccionados y evita repetirlos.';
  end if;

  -- El número de filas activas distintas debe coincidir con la selección.
  -- Los bloqueos duran hasta confirmar esta edición.
  perform 1 from services where active and id in (
    select val #>> '{}' from jsonb_array_elements(f->'serviceIds') t(val) where jsonb_typeof(val)='string'
  ) for share;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(f->'serviceIds') then
    raise exception 'Elige servicios disponibles sin repetirlos.';
  end if;
  perform 1 from areas where active and id in (
    select val #>> '{}' from jsonb_array_elements(f->'areaIds') t(val) where jsonb_typeof(val)='string'
  ) for share;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(f->'areaIds') then
    raise exception 'Elige comunas disponibles sin repetirlas.';
  end if;

  photo := f->>'photo';
  if jsonb_typeof(f->'photo') <> 'string' or octet_length(photo)>80000 then
    raise exception 'La foto supera el tamaño permitido.';
  end if;
  if photo<>'' then
    if not starts_with(photo,'data:image/jpeg;base64,') then
      raise exception 'La foto debe estar en formato JPEG.';
    end if;
    encoded := substr(photo,length('data:image/jpeg;base64,')+1);
    begin
      jpeg := decode(encoded,'base64');
    exception when invalid_parameter_value or invalid_text_representation then
      raise exception 'La foto está dañada. Selecciona otra.';
    end;
    -- Control de envoltura y marcadores. La web recorta y vuelve a codificar.
    if octet_length(jpeg)<64 or substring(jpeg from 1 for 3)<>decode('ffd8ff','hex')
       or substring(jpeg from octet_length(jpeg)-1 for 2)<>decode('ffd9','hex')
       or translate(encode(jpeg,'base64'),E'\r\n','')<>encoded then
      raise exception 'No pudimos leer la foto JPEG. Selecciona otra.';
    end if;
  end if;

  update profiles set professional=f || jsonb_build_object('title',heading,'bio',about)
    where id=uid and role='provider';
  return jsonb_build_object('state',atempo_private.snapshot());
end;
$$;

create or replace function public.atempo_act(payload jsonb) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select case when $1->>'type'='professional' then atempo_private.save_professional($1)
              else atempo_private.mutate($1) end
$$;

revoke all on function atempo_private.save_professional(jsonb) from public, anon, authenticated;
grant execute on function atempo_private.save_professional(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
