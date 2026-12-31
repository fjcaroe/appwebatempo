-- Comparar el listado 018 con la disponibilidad puntual de 011. Datos efímeros.
begin;
set local statement_timeout = '30s';
set local search_path=atempo_private,pg_catalog;

do $calendar$
declare
  client uuid:=gen_random_uuid();
  other_client uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  backup uuid:=gen_random_uuid();
  area text:=gen_random_uuid()::text;
  svc text:=gen_random_uuid()::text;
  first_post text:=gen_random_uuid()::text;
  second_post text:=gen_random_uuid()::text;
  restricted text:=gen_random_uuid()::text;
  archived text:=gen_random_uuid()::text;
  today date:=(now() at time zone 'America/Santiago')::date+3;
  stamp timestamp:=today+time '08:30:45';
  me profiles;
  item jsonb;
  expected jsonb;
  result jsonb;
  slot text:=to_char(today+80,'YYYY-MM-DD')||'T10:00';
  changes text;
begin
  insert into auth.users(id,email) select id,id::text||'@example.test'
    from unnest(array[client,other_client,worker,backup]) people(id);
  insert into areas(id,name,active) values(area,'Zona '||area,true);
  insert into services(id,name,price,active) values(svc,'Servicio '||svc,15000,true);
  insert into profiles(id,role,name,phone,birth,verified) values
    (client,'client','Cliente A','+56900000001','1990-01-01',true),
    (other_client,'client','Cliente B','+56900000002','1990-01-01',true),
    (worker,'provider','Prestador A','+56900000003','1990-01-01',true),
    (backup,'provider','Prestador B','+56900000004','1990-01-01',true);
  update profiles set professional=jsonb_build_object(
    'serviceIds',jsonb_build_array(svc),'areaIds',jsonb_build_array(area),
    'days',case when id=worker then '[1,2,3,4,5,6,7]'::jsonb else '[1,4,6]'::jsonb end,
    'start',case when id=worker then '08:00' else '18:00' end,
    'end',case when id=worker then '12:00' else '19:00' end)
    where id in (worker,backup);
  update settings set lead_minutes=30 where id=1;
  insert into board_posts(id,provider_id,area_id,title,description,active) values
    (first_post,worker,area,'Primer aviso','Servicio ficticio uno',true),
    (second_post,worker,area,'Segundo aviso','Servicio ficticio dos',true),
    (restricted,backup,area,'Días alternos','Servicio ficticio tres',true),
    (archived,worker,area,'Cerrado','Servicio archivado',false);
  insert into board_offers(post_id,client_id,work_day,start_hour,amount,status) values
    (first_post,client,today+80,'10:00',15000,'accepted'),
    (second_post,other_client,today+80,'10:00',15000,'pending'),
    (archived,client,today+5,'10:00',15000,'withdrawn');
  insert into bookings("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status)
    values (other_client,worker,svc,area,today,'10:00',15000,1800,'credit','accepted'),
           (client,null,svc,area,today,'11:00',15000,1800,'credit','pending');
  select * into strict me from profiles where id=client;

  -- La hora de una oferta lejana es prioritaria solo en su aviso y para su titular.
  -- La oferta retirada conserva el aviso histórico, pero no le da horarios.
  result:=board_state(me,stamp);
  if (select count(*) from jsonb_array_elements(result->'offers') f
        where f->>'postId' in(first_post,second_post,archived))<>2
     or (select count(*) from jsonb_array_elements(result->'posts') p
        where p->>'id' in(first_post,second_post,restricted,archived))<>4 then
    raise exception 'Cambió la visibilidad de la oferta privada o del aviso cerrado.';
  end if;
  for item in select p from jsonb_array_elements(result->'posts') p
    where p->>'id' in(first_post,second_post,restricted,archived) loop
    select coalesce(jsonb_agg(to_char(d,'YYYY-MM-DD')||'T'||h order by d,h),'[]'::jsonb) into expected
      from (
        select x.work_day as d,x.hour_text as h from board_slots(stamp,item->>'id') x
        where x.work_day+x.hour_text::time>=date_trunc('minute',stamp)+interval '30 minutes'
          and not exists(select 1 from bookings b where b."clientId"=client and b.status<>'cancelled'
            and b."date"=x.work_day and b."time"=x.hour_text)
        order by exists(select 1 from board_offers o where o.post_id=item->>'id' and o.client_id=client
            and o.status in ('pending','accepted') and o.work_day=x.work_day and o.start_hour=x.hour_text) desc,
          x.work_day,x.hour_text limit 60
      ) old_slots;
    if item->'slots' is distinct from expected then raise exception 'Diferencia con la comprobación puntual.'; end if;
    if item->>'id' in(first_post,second_post) and
       (jsonb_array_length(expected)<>60 or expected->>0<>to_char(today,'YYYY-MM-DD')||'T09:00'
        or (expected ? slot) is distinct from (item->>'id'=first_post)) then
      raise exception 'Límite de 60, minuto de anticipación u oferta privada incorrectos.';
    end if;
  end loop;
  update bookings set status='cancelled',"cancelledBy"=other_client
    where "providerId"=worker and "clientId"=other_client;
  if not exists(select 1 from jsonb_array_elements(board_state(me,stamp)->'posts') p
       where p->>'id'=first_post and (p->'slots') ? (to_char(today,'YYYY-MM-DD')||'T10:00')) then
    raise exception 'El horario cancelado no se liberó.';
  end if;
  -- El historial propio sigue visible al cambiar la ficha o la comuna.
  foreach changes in array array['age','zone','coverage','approval'] loop
    update profiles set verified=changes<>'approval',
      birth=case when changes='age' then today-interval '17 years' else date '1990-01-01' end,
      professional=jsonb_set(professional,'{areaIds}',case when changes='coverage'
        then '[]'::jsonb else jsonb_build_array(area) end) where id=worker;
    update areas set active=changes<>'zone' where id=area;
    select p into strict item from jsonb_array_elements(board_state(me,stamp)->'posts') p where p->>'id'=first_post;
    if item->'slots' is distinct from '[]'::jsonb then raise exception 'La ficha dejó de ser elegible.'; end if;
  end loop;
end;
$calendar$;
rollback;
