begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 owner_id uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); m3 uuid:=gen_random_uuid();
 c uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); ap uuid:=gen_random_uuid();
 n uuid; other_n uuid; task_id uuid; at_time timestamptz:=now()+interval '2 days';
begin
 begin
  insert into auth.users(id,email,aud,role) select x,x::text||'@notification-test.invalid','authenticated','authenticated' from unnest(array[owner_id,worker,other,outsider]) x;
  insert into public.tenants(id,slug,name,industry,status) values(t,'notification-test-'||left(t::text,8),'Synthetic notification test','Dental Clinic','active');
  insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active'),(b2,t,'Other branch','Lahore','active');
  insert into public.memberships(id,tenant_id,user_id) values(m,t,owner_id),(m2,t,worker),(m3,t,other);
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m2,id,b from public.roles where tenant_id is null and key='receptionist';
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m3,id,b2 from public.roles where tenant_id is null and key='branch_manager';
  insert into public.customers(id,tenant_id,full_name,phone_e164) values(c,t,'Synthetic customer','+923001234567');
  insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
  insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values(s,t,cat,'Test service',30,500000);
  insert into public.staff_profiles(id,tenant_id,display_name) values(staff,t,'Test provider');
  insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
  values(ap,t,b,c,s,staff,at_time,at_time+interval '30 minutes',at_time,at_time+interval '30 minutes',500000,'confirmed','reception');
  perform private.log_audit_event('appointment.created',t,'appointment',ap::text,'success','{}'::jsonb);
  select id into n from public.notifications where tenant_id=t and recipient_id=worker;
  select id into other_n from public.notifications where tenant_id=t and recipient_id=owner_id;
  if n is null or other_n is null or exists(select 1 from public.notifications where tenant_id=t and recipient_id in (other,outsider)) then raise exception 'notification routing failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',worker,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  if public.notification_unread(t)<>1 or (select count(*) from public.notifications where tenant_id=t)<>1 then raise exception 'personal inbox failed'; end if;
  if public.notification_command(t,jsonb_build_object('op','read','notificationId',other_n))<>0 then raise exception 'modified another recipient'; end if;
  if public.notification_command(t,jsonb_build_object('op','read','notificationId',n))<>1 then raise exception 'mark read failed'; end if;
  if public.notification_unread(t)<>0 then raise exception 'read count failed'; end if;
  perform public.notification_command(t,jsonb_build_object('op','unread','notificationId',n));
  if public.notification_unread(t)<>1 then raise exception 'unread failed'; end if;
  perform public.notification_command(t,jsonb_build_object('op','archive','notificationId',n));
  if public.notification_unread(t)<>0 then raise exception 'archive failed'; end if;
  perform public.notification_command(t,jsonb_build_object('op','restore','notificationId',n));
  if public.notification_unread(t)<>1 then raise exception 'restore failed'; end if;
  perform public.notification_command(t,'{"op":"read_all"}');
  if public.notification_unread(t)<>0 then raise exception 'read all failed'; end if;
  perform public.notification_command(t,'{"op":"preference","category":"appointments","enabled":false}');
  execute 'reset role';
  perform private.log_audit_event('appointment.status_changed',t,'appointment',ap::text,'success','{"status":"cancelled"}');
  if (select count(*) from public.notifications where tenant_id=t and recipient_id=worker)<>1 then raise exception 'mute failed'; end if;
  if (select count(*) from public.notifications where tenant_id=t and recipient_id=owner_id)<>2 then raise exception 'owner routing failed'; end if;
  if to_regclass('public.work_tasks') is not null then
   task_id:=gen_random_uuid();
   execute 'insert into public.work_tasks(id,tenant_id,branch_id,title,assignee_id,priority,due_at,created_by) values($1,$2,$3,''Overdue test'',$4,''urgent'',now()-interval ''1 day'',$5)' using task_id,t,b,worker,owner_id;
   perform private.log_audit_event('task.changed',t,'task',task_id::text,'success','{"operation":"create"}');
   if not exists(select 1 from public.notifications where tenant_id=t and recipient_id=worker and resource_id=task_id and title='Task assigned') then raise exception 'task assignment failed'; end if;
   execute 'set local role authenticated';
   perform public.notification_refresh(t);
   perform public.notification_refresh(t);
   if (select count(*) from public.notifications where tenant_id=t and resource_id=task_id and title='Overdue task' and priority='urgent')<>1 then raise exception 'due refresh/dedup failed'; end if;
   execute 'reset role';
  end if;
  if to_regclass('public.crm_leads') is not null then
   execute 'with st as (insert into public.crm_stages(tenant_id,name,position) values($1,''Test stage'',10) returning id), l as (insert into public.crm_leads(tenant_id,stage_id,branch_id,assignee_id,name,source,value_paisa,probability,created_by) select $1,id,$2,$3,''Synthetic lead'',''website'',0,0,$3 from st returning id) insert into public.crm_followups(tenant_id,lead_id,title,due_at,created_by) select $1,id,''Test due'',now()-interval ''1 hour'',$3 from l' using t,b,owner_id;
  end if;
  if to_regclass('public.inventory_items') is not null then
   execute 'insert into public.inventory_items(tenant_id,branch_id,sku,name,unit,reorder_level,on_hand) values($1,$2,''TEST'',''Test stock'',''each'',5,1)' using t,b;
  end if;
  if to_regclass('public.package_purchases') is not null then
   execute 'with p as (insert into public.package_plans(tenant_id,name,kind,service_ids,sessions,validity_days,price_paisa) values($1,''Synthetic plan'',''package'',array[$4],2,30,100000) returning id) insert into public.package_purchases(tenant_id,branch_id,customer_id,plan_id,plan_name,kind,service_ids,sessions_total,sessions_remaining,starts_on,expires_on,price_paisa,method,reference,sold_by) select $1,$2,$3,id,''Synthetic plan'',''package'',array[$4],2,2,current_date-25,current_date+4,100000,''cash'','''',$5 from p' using t,b,c,s,owner_id;
  end if;
  if to_regclass('public.whatsapp_messages') is not null then
   execute 'insert into public.whatsapp_messages(tenant_id,branch_id,appointment_id,customer_id,appointment_start,kind,due_at,status) values($1,$2,$3,$4,$5,''confirmation'',now(),''failed'')' using t,b,ap,c,at_time;
  end if;
  if to_regclass('public.report_schedule_runs') is not null then
   execute 'with sch as (insert into public.report_schedules(tenant_id,owner_id,branch_id,frequency,local_time,time_zone,next_run_at) values($1,$2,$3,''daily'',''09:00'',''Asia/Karachi'',now()+interval ''1 day'') returning id) insert into public.report_schedule_runs(tenant_id,schedule_id,scheduled_for,period_from,period_to,outcome) select $1,id,now(),current_date-1,current_date-1,''queued'' from sch' using t,owner_id,b;
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  perform public.notification_refresh(t);
  perform public.notification_refresh(t);
  if to_regclass('public.crm_leads') is not null and (select count(*) from public.notifications where tenant_id=t and category='crm' and title='Lead follow-up due')<>1 then raise exception 'CRM due notification failed'; end if;
  if to_regclass('public.inventory_items') is not null and (select count(*) from public.notifications where tenant_id=t and category='inventory' and title='Low-stock item')<>1 then raise exception 'stock due notification failed'; end if;
  if to_regclass('public.package_purchases') is not null and (select count(*) from public.notifications where tenant_id=t and category='packages' and title='Package expiring soon')<>1 then raise exception 'package expiry notification failed'; end if;
  if to_regclass('public.whatsapp_messages') is not null and (select count(*) from public.notifications where tenant_id=t and category='messaging')<>1 then raise exception 'WhatsApp failure notification failed'; end if;
  if to_regclass('public.report_schedule_runs') is not null and (select count(*) from public.notifications where tenant_id=t and category='reports')<>1 then raise exception 'report dispatch notification failed'; end if;
  execute 'reset role';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  if public.notification_unread(t)<>0 or exists(select 1 from public.notifications where tenant_id=t) then raise exception 'branch leak'; end if;
  execute 'reset role';
  update public.memberships set status='suspended' where id=m2;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',worker,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  if exists(select 1 from public.notifications where tenant_id=t) then raise exception 'revoked access leaked'; end if;
  begin perform public.notification_command(t,'{"op":"read_all"}'); raise exception 'suspended action accepted'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
  if exists(select 1 from public.notifications where tenant_id=t) then raise exception 'outsider leak'; end if;
  begin perform public.notification_refresh(t); raise exception 'outsider refresh accepted'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  raise exception using errcode='PT999',message='rollback synthetic notification fixtures';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic notification fixtures' then raise; end if;
 end;
end $test$;
$verify$, 'Notification routing, recipient and branch isolation, preferences, unread state and overdue deduplication');
select * from finish();
rollback;
