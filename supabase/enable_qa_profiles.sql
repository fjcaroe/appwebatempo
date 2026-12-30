-- Solo QA. Sustituir los marcadores por el UUID y alias comprobados en Authentication.
-- Ejecutar como propietario después de 006. Es seguro repetir la habilitación.
begin;
set local lock_timeout='5s';
do $enable$
declare
  account uuid := '<UUID verificado>'::uuid;
  original atempo_private.profiles%rowtype;
begin
  select p.* into strict original
  from atempo_private.profiles p
  join atempo_private.web_accounts w on w.account_id=p.id
  join auth.users u on u.id=p.id
  where p.id=account and p.qa_owner is null and p.role='provider'
    and w.handle='<alias verificado>' and u.raw_app_meta_data->>'atempo_handle'=w.handle
    and u.email=w.handle||'@piloto.atempo.invalid'
  for update of p;

  insert into atempo_private.profiles(id,qa_owner,role,name,phone,birth,verified)
    select gen_random_uuid(),account,r,original.name,original.phone,original.birth,true
    from (values ('client'),('admin')) roles(r)
    on conflict(account_id,role) do nothing;
  update atempo_private.profiles set qa_switch=true where id=account;
end;
$enable$;
commit;
