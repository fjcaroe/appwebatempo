-- Solo Sengo QA, después de 015. Carga de ejemplos del equipo, sin imitar
-- sesiones de usuarios ni generar ofertas, cobros, reservas o notificaciones.
begin;
set local lock_timeout='5s';
set local statement_timeout='20s';

do $seed$
declare
  first_handle constant text := current_setting('atempo.test_handle_a');
  second_handle constant text := current_setting('atempo.test_handle_b');
  item record;
  worker atempo_private.profiles%rowtype;
  customer atempo_private.profiles%rowtype;
  stamp timestamp := now() at time zone 'America/Santiago';
  listing text;
  inserted_ids text[] := array[]::text[];
  previous text;
begin
  if first_handle = second_handle or coalesce(first_handle,'')='' or coalesce(second_handle,'')='' then
    raise exception 'Se necesitan dos cuentas QA distintas.';
  end if;
  select p.* into strict customer
    from atempo_private.profiles p join atempo_private.web_accounts w using(account_id)
    where w.handle=second_handle and p.role='client';

  for item in select * from (values
    (first_handle,'area3','San Miguel','Organización de fotografías',
      'Ordenamos fotos impresas por fecha o por tema y armamos un álbum en una hora.'),
    (second_handle,'area4','Vitacura','Compras en el barrio',
      'Preparamos la lista y te acompaño a comprar a pie durante una hora. Las compras se pagan por separado.'),
    (first_handle,'area2','Ñuñoa','Cuidado de plantas',
      'Riego y limpieza de plantas de interior y terraza durante una hora en tu domicilio.'),
    (second_handle,'area4','Vitacura','Lectura en voz alta',
      'Leemos el libro o diario que elijas, con pausas para conversar durante una hora.'),
    (first_handle,'area1','Providencia','Paseo de perros',
      'Paseo individual de una hora por el barrio, con pausas para tomar agua.'),
    (second_handle,'area4','Vitacura','Ayuda con el celular',
      'Practicamos videollamadas, envío de fotos y ajuste del tamaño de letra durante una hora. Sin compartir claves.')
  ) as examples(handle,area_id,commune,title,description)
  loop
    select p.* into strict worker
      from atempo_private.profiles p
      join atempo_private.web_accounts w using(account_id)
      join atempo_private.areas a on a.id=item.area_id and a.active and a.name=item.commune
      where w.handle=item.handle and p.role='provider' and p.qa_switch and p.verified
        and p.birth<=(stamp::date-interval '18 years')::date and (p.professional->'areaIds') ? a.id
      for no key update of p;
    -- No duplicar ni reabrir un aviso que los participantes cerraron.
    select id into previous from atempo_private.board_posts
      where provider_id=worker.id and area_id=item.area_id and lower(title)=lower(item.title)
      limit 1;
    if found then continue; end if;
    if (select count(*) from atempo_private.board_posts where active and provider_id=worker.id)>=5
       or exists(select 1 from atempo_private.services where active and lower(name)=lower(item.title)) then
      raise exception 'Revisar la cuota o el catálogo antes de cargar %',item.title;
    end if;
    insert into atempo_private.board_posts(provider_id,area_id,title,description)
      values(worker.id,item.area_id,item.title,'Ejemplo de QA · '||item.description)
      returning id into listing;
    inserted_ids:=array_append(inserted_ids,listing);
  end loop;
  -- Validar la misma proyección que consulta la ficha de cliente, con su
  -- disponibilidad, plazos y reservas previas antes de confirmar la carga.
  if (select count(*) from jsonb_array_elements(atempo_private.board_state(customer,stamp)->'posts') post
      where post->>'id'=any(inserted_ids) and jsonb_array_length(post->'slots')>0) <> cardinality(inserted_ids) then
    raise exception 'Hay un ejemplo sin horarios para el cliente de QA.';
  end if;
end;
$seed$;
commit;
