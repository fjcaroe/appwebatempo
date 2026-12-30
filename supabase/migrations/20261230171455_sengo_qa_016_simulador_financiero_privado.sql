-- Los importes y el permiso se entregan solo en una sesión de administración habilitada.
-- Ningún dato del simulador se escribe desde el navegador.
create table atempo_private.forecast_access (
  account_id uuid primary key references auth.users(id) on delete cascade,
  admin_id uuid unique not null references atempo_private.profiles(id) on delete cascade,
  assumptions jsonb not null check (jsonb_typeof(assumptions) = 'object')
);
alter table atempo_private.forecast_access enable row level security;
revoke all on atempo_private.forecast_access from public, anon, authenticated, service_role;

-- Conservar la definición activa de snapshot y sus permisos. Fallar si cambió el ancla.
do $migration$
declare
  src text := pg_get_functiondef('atempo_private.snapshot()'::regprocedure);
  marker constant text := 'if exists(select 1 from profiles o where o.id=auth.uid() and o.qa_switch) then';
  addition constant text := $guard$
        if me.role = 'admin' and me.account_id = auth.uid() and me.qa_owner = auth.uid() then
          result := result || coalesce((
            select jsonb_build_object('privateForecast', a.assumptions)
            from atempo_private.forecast_access a
            where a.account_id = auth.uid() and a.admin_id = me.id
          ), '{}'::jsonb);
        end if;
  $guard$;
begin
  if array_length(string_to_array(src, marker),1) <> 2 or position('privateForecast' in src)>0 then
    raise exception 'Revisar la definición de snapshot antes de instalar el simulador.';
  end if;
  execute replace(src,marker,marker || addition);
end $migration$;
