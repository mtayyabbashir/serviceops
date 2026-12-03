begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 c uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); a3 uuid:=gen_random_uuid();
 k uuid:=gen_random_uuid(); p jsonb; msg record; next_time timestamptz:=now()+interval '3 days';
begin
 begin
  insert into auth.users(id,email,aud,role) select x,x::text||'@wa-test.invalid','authenticated','authenticated' from unnest(array[u,outsider]) x;
  insert into public.tenants(id,slug,name,industry,status) values(t,'wa-test-'||left(t::text,8),'Synthetic WhatsApp test','Dental Clinic','active');
  insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active');
  insert into public.memberships(id,tenant_id,user_id) values(m,t,u);
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
  insert into public.customers(id,tenant_id,full_name,phone_e164) values(c,t,'Synthetic customer','+923001234567');
  insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
  insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values(s,t,cat,'Test service',30,500000);
  insert into public.staff_profiles(id,tenant_id,display_name) values(staff,t,'Synthetic provider');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  p:=jsonb_build_object('op','settings','enabled',true,'confirmations',true,'reminders',true,'reminderHours',24,'version',1);
  if public.whatsapp_command(t,k,p)<>t or public.whatsapp_command(t,k,p)<>t then raise exception 'idempotency failed'; end if;
  execute 'reset role';
  insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
  values(a,t,b,c,s,staff,next_time,next_time+interval '30 minutes',next_time,next_time+interval '30 minutes',500000,'confirmed','reception');
  if exists(select 1 from public.whatsapp_messages where appointment_id=a) then raise exception 'message without consent'; end if;
  execute 'set local role authenticated';
  perform public.whatsapp_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c,'optedIn',true,'source','written','confirmed',true));
  begin perform public.whatsapp_claim(t,1); raise exception 'user may claim queue'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
  values(a2,t,b,c,s,staff,next_time+interval '1 hour',next_time+interval '90 minutes',next_time+interval '1 hour',next_time+interval '90 minutes',500000,'confirmed','reception');
  if (select count(*) from public.whatsapp_messages where appointment_id=a2)<>2 then raise exception 'confirmation/reminder missing'; end if;
  select * into msg from public.whatsapp_claim(t,1);
  if msg.id is null or msg.kind<>'confirmation' or msg.phone<> '+923001234567' then raise exception 'claim failed'; end if;
  if exists(select 1 from public.whatsapp_claim(t,1)) then raise exception 'duplicate claim or premature reminder'; end if;
  if not public.whatsapp_finish(t,msg.id,msg.attempt,'accepted','wamid.test.'||msg.id::text,null) then raise exception 'finish failed'; end if;
  if not public.whatsapp_delivery(t,'wamid.test.'||msg.id::text,'delivered',null) then raise exception 'delivery failed'; end if;
  if not public.whatsapp_delivery(t,'wamid.test.'||msg.id::text,'read',null) then raise exception 'read failed'; end if;
  if public.whatsapp_delivery(t,'wamid.test.'||msg.id::text,'accepted',null) then raise exception 'late webhook regressed status'; end if;
  execute 'set local role authenticated';
  perform public.whatsapp_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c,'optedIn',false,'source','withdrawal','confirmed',false));
  if exists(select 1 from public.whatsapp_messages where appointment_id=a2 and status='queued') then raise exception 'withdrawal failed'; end if;
  execute 'reset role';
  -- Re-grant, then verify signed-webhook worker path revokes the consent idempotently.
  execute 'set local role authenticated';
  perform public.whatsapp_command(t,gen_random_uuid(),jsonb_build_object('op','consent','customerId',c,'optedIn',true,'source','written','confirmed',true));
  execute 'reset role';
  if public.whatsapp_opt_out(t,'+923001234567')<>1 then raise exception 'inbound opt out failed'; end if;
  if public.whatsapp_opt_out(t,'+923001234567')<>0 then raise exception 'duplicate inbound opt out'; end if;
  insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
  values(a3,t,b,c,s,staff,next_time+interval '2 hours',next_time+interval '150 minutes',next_time+interval '2 hours',next_time+interval '150 minutes',500000,'confirmed','reception');
  if exists(select 1 from public.whatsapp_messages where appointment_id=a3) then raise exception 'withdrawn consent queued'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  if exists(select 1 from public.whatsapp_messages where tenant_id=t) then raise exception 'tenant leak'; end if;
  begin perform public.whatsapp_command(t,gen_random_uuid(),p); raise exception 'outsider update accepted'; exception when insufficient_privilege then if sqlerrm<>'forbidden' then raise; end if; end;
  execute 'reset role';
  raise exception using errcode='PT999',message='rollback synthetic whatsapp';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic whatsapp' then raise; end if;
 end;
end $test$;
$verify$, 'Consent, notification queue, delivery progression, duplicate prevention and isolation');
select * from finish();
rollback;
