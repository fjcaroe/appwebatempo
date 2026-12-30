-- Sengo QA · ejecutar después de 005. No habilita ninguna cuenta por defecto.
begin;
set local lock_timeout='5s';

-- El perfil original conserva su UUID. Los adicionales no tienen credenciales
-- propias. Todos siguen sujetos a la FK de Auth y a las políticas de profiles.
alter table atempo_private.profiles
  add column qa_owner uuid references atempo_private.profiles(id) on delete cascade,
  add column qa_switch boolean not null default false,
  add constraint qa_primary_only check (qa_owner is null or (qa_owner<>id and not qa_switch));
alter table atempo_private.profiles
  add column account_id uuid generated always as (coalesce(qa_owner,id)) stored
    references auth.users(id) on delete cascade,
  add constraint one_profile_per_role unique(account_id,role),
  drop constraint profiles_id_fkey;

-- El contexto solo dura la llamada a atempo_as. Nunca se cambia auth.uid(),
-- la sesión, la aprobación del prestador ni el rol de un perfil existente.
create function atempo_private.active_profile() returns uuid
language plpgsql stable security definer
set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  wanted text := nullif(current_setting('atempo.qa_role',true),'');
  actor uuid;
begin
  if wanted is null then return auth.uid(); end if;
  select p.id into actor from profiles owner join profiles p on p.account_id=owner.id
    where owner.id=auth.uid() and owner.qa_switch and p.role=wanted;
  if not found then raise exception 'Perfil no autorizado para esta cuenta.'; end if;
  return actor;
end;
$$;
revoke all on function atempo_private.active_profile() from public,anon,authenticated;

-- Actualiza únicamente la resolución de la identidad de negocio en las
-- definiciones de 002, 004 y 005. CREATE OR REPLACE conserva permisos y firmas.
-- Si el esquema no coincide, aborta antes de habilitar la nueva RPC.
do $migration$
declare
  fn regprocedure;
  src text;
begin
  foreach fn in array array[
    'atempo_private.mutate(jsonb)'::regprocedure,
    'atempo_private.save_professional(jsonb)'::regprocedure,
    'atempo_private.review_flow(jsonb)'::regprocedure,
    'atempo_private.documents_state()'::regprocedure,
    'atempo_private.snapshot()'::regprocedure
  ] loop
    src := pg_get_functiondef(fn);
    if strpos(src,'auth.uid()')=0 then raise exception 'Definición inesperada de %',fn; end if;
    src := replace(src,'auth.uid()','atempo_private.active_profile()');
    if fn='atempo_private.snapshot()'::regprocedure then
      if strpos(src,'auth.users u on u.id=p.id')=0 or strpos(src,'return result;')=0 then
        raise exception 'Revisa la versión de snapshot';
      end if;
      src := replace(src,'auth.users u on u.id=p.id','auth.users u on u.id=p.account_id');
      src := replace(src,'return result;', $state$
        if exists(select 1 from profiles o where o.id=auth.uid() and o.qa_switch) then
          return result || jsonb_build_object('accountId',auth.uid(),'qaRoles',
            (select jsonb_agg(p.role order by p.role) from profiles p where p.account_id=auth.uid()));
        end if;
        return result;
      $state$);
    end if;
    execute src;
  end loop;

  -- Una cuenta con acceso administrativo queda fuera de la recuperación
  -- pública por código, incluso al trabajar como cliente o prestador.
  src := pg_get_functiondef('atempo_private.web_access(text,text,text,text,uuid)'::regprocedure);
  if array_length(string_to_array(src,$old$p.id=u.id and p.role='admin'$old$),1)<>3 then
    raise exception 'Revisa la versión de web_access';
  end if;
  execute replace(src,$old$p.id=u.id and p.role='admin'$old$,
                       $new$p.account_id=u.id and p.role='admin'$new$);
end;
$migration$;

create function public.atempo_as(role_in text,payload jsonb default null) returns jsonb
language plpgsql volatile security invoker
set search_path='' as $$
declare
  previous_role text := coalesce(current_setting('atempo.qa_role',true),'');
  result jsonb;
begin
  if role_in is null or role_in not in ('client','provider','admin') then
    raise exception 'Perfil no válido.';
  end if;
  perform set_config('atempo.qa_role',role_in,true);
  -- Ambas RPC verifican la sesión original con check_access. La resolución
  -- del actor vuelve a comprobar el vínculo antes de leer o escribir datos.
  if payload is null then result := public.atempo_state();
  else result := public.atempo_act(payload);
  end if;
  perform set_config('atempo.qa_role',previous_role,true);
  return result;
end;
$$;
revoke all on function public.atempo_as(text,jsonb) from public,anon,authenticated;
grant execute on function public.atempo_as(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
