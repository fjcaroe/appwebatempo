-- Sengo QA · 010 · después de 009. Límite compartido entre instancias y perfiles.
begin;
set local lock_timeout='5s';

-- Hasta tres filas por titular. Las marcas vencidas se descartan al reutilizar
-- una ventana. El límite se aplica a solicitudes que confirman la transacción.
create table atempo_private.request_windows (
  account_id uuid not null references auth.users(id) on delete cascade,
  bucket text not null check (bucket in ('action','activity','state')),
  hits timestamptz[] not null default '{}' check (cardinality(hits)<=180),
  primary key (account_id,bucket)
);
alter table atempo_private.request_windows enable row level security;
revoke all on atempo_private.request_windows from public,anon,authenticated,service_role;

create function atempo_private.guard_request(kind text) returns void
language plpgsql volatile security invoker set search_path=pg_catalog,atempo_private,pg_temp as $$
declare
  owner_id uuid:=auth.uid();
  capacity integer:=case kind when 'action' then 30 when 'activity' then 60 when 'state' then 180 end;
  recent timestamptz[];
  stamp timestamptz;
begin
  if owner_id is null or capacity is null then raise sqlstate 'PT403' using message='Acceso denegado.'; end if;
  insert into request_windows(account_id,bucket) values(owner_id,kind) on conflict do nothing;
  -- Solo se serializan las llamadas del mismo titular y categoría. Tomamos la
  -- hora tras adquirir el bloqueo para no contar el tiempo de espera dos veces.
  select w.hits into strict recent from request_windows w
    where w.account_id=owner_id and w.bucket=kind for update;
  stamp:=clock_timestamp();
  recent:=array(select t from unnest(recent) as a(t) where t>stamp-interval '60 seconds');
  if cardinality(recent)>=capacity then
    raise sqlstate 'PT429' using message='Demasiadas solicitudes. Espera un minuto y vuelve a intentar.';
  end if;
  update request_windows w set hits=array_append(recent,stamp)
    where w.account_id=owner_id and w.bucket=kind;
end;
$$;
revoke all on function atempo_private.guard_request(text) from public,anon,authenticated,service_role;

-- Sustituimos las definiciones en sitio conservando permisos, firmas y OID.
-- atempo_as ya delega en state o act. atempo_book_once llama a act al crear
-- la reserva o a state al reproducir el resultado. Se consume una sola cuota.
-- atempo_track conserva sus propios límites por origen y visita de 007.
alter function public.atempo_state() volatile;
alter function public.atempo_activity(text,integer,text,text,text,bigint) volatile;
do $guard$
declare
  fn regprocedure;
  category text;
  marker text;
  src text;
begin
  for fn, category, marker in values
    ('public.atempo_act(jsonb)'::regprocedure,'action','perform atempo_private.check_access();'),
    ('public.atempo_state()'::regprocedure,'state','perform atempo_private.check_access();'),
    ('public.atempo_activity(text,integer,text,text,text,bigint)'::regprocedure,'activity',
      $admin$if me.role is distinct from 'admin' then raise sqlstate 'PT403' using message='Solo administración.'; end if;$admin$)
  loop
    src:=pg_get_functiondef(fn);
    if cardinality(string_to_array(src,marker))<>2 or strpos(src,'atempo_private.guard_request(')>0
       or not (select prosecdef and provolatile='v' from pg_proc where oid=fn) then
      raise exception 'Revisa la definición de % antes de instalar el límite.',fn;
    end if;
    execute replace(src,marker,marker||format(E'\n  perform atempo_private.guard_request(%L);',category));
  end loop;
end;
$guard$;
notify pgrst,'reload schema';
commit;
