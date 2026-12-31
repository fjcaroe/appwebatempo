-- Distribución de measure-board-postgres.sh para PGlite en memoria.
create table bench_people as
  select gen_random_uuid() id,n,case when n<=80 then 'client' when n<=100 then 'provider' else 'admin' end role
  from generate_series(1,101) n;
insert into auth.users(id,email) select id,id::text||'@example.test' from bench_people;
insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
  select id,role,'Prueba '||n,'+56900000001','1990-01-01',true,
    case when role='provider' then
      '{"title":"Prueba","bio":"Perfil ficticio de capacidad.","years":1,"photo":"","areaIds":["area1"],
        "serviceIds":["s1"],"days":[1,2,3,4,5,6,7],"start":"09:00","end":"11:00"}'::jsonb end
  from bench_people;
insert into atempo_private.board_posts(provider_id,area_id,title,description,created_at)
  select id,'area1','Aviso de prueba','Servicio ficticio para mediciones.',now()-n*interval '1 second'
  from bench_people where role='provider';
with added as (
  insert into atempo_private.bookings("clientId","providerId","serviceId","areaId","date","time",
    price,commission,card,status)
  select c.id,p.id,'s1','area1',(now() at time zone 'America/Santiago')::date+8+
    (array[0,1,3,6])[(c.n-1)%4+1]+day_offset,'09:00',24990,2999,'debit','accepted'
  from bench_people c join bench_people p on p.n=81+(c.n-1)/4
  cross join lateral generate_series(0,(c.n-1)%4) day_offset where c.role='client'
  returning id,"clientId","providerId"
)
insert into atempo_private.notices("userId","bookingId",subject,body)
  select recipient,id,'Reserva confirmada · '||id,'Confirmación de prueba.'
  from added cross join lateral unnest(array["clientId","providerId"]) recipient;
analyze;
