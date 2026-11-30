begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid();
 t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid();
 c uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); inv uuid; pay uuid:=gen_random_uuid(); d date:=(now() at time zone 'Asia/Karachi')::date;
 start_at timestamptz:=((now() at time zone 'Asia/Karachi')::date::timestamp+interval '10 hours') at time zone 'Asia/Karachi';
 n numeric; r record;
begin
 begin
  insert into auth.users(id,email,aud,role) select x,x::text||'@report-test.invalid','authenticated','authenticated' from unnest(array[u,outsider,manager]) x;
  insert into public.tenants(id,slug,name,industry,status) values(t,'report-test-'||left(t::text,8),'Synthetic report test','Dental Clinic','active');
  insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active'),(b2,t,'Other branch','Lahore','active');
  insert into public.memberships(id,tenant_id,user_id) values(m,t,u),(m2,t,manager);
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
  insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m2,id,b from public.roles where tenant_id is null and key='branch_manager';
  insert into public.customers(id,tenant_id,full_name,phone_e164) values(c,t,'Synthetic customer','+923001234567');
  insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
  insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values(s,t,cat,'Test service',30,500000);
  insert into public.staff_profiles(id,tenant_id,display_name) values(staff,t,'Test provider');
  insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
  values(a,t,b,c,s,staff,start_at,start_at+interval '30 minutes',start_at,start_at+interval '30 minutes',500000,'completed','reception'),
    (a2,t,b2,c,s,staff,start_at+interval '1 hour',start_at+interval '90 minutes',start_at+interval '1 hour',start_at+interval '90 minutes',500000,'completed','reception');
  select id into inv from public.invoices where appointment_id=a;
  insert into public.payment_records(id,tenant_id,invoice_id,amount_paisa,method,idempotency_key,recorded_by) values(pay,t,inv,300000,'cash',gen_random_uuid(),u);
  update public.invoices set paid_paisa=300000,status='partial' where id=inv;
  if to_regclass('public.payment_refunds') is not null then
    execute 'insert into public.payment_refunds(tenant_id,invoice_id,payment_id,amount_paisa,reason,idempotency_key,authorized_by) values($1,$2,$3,50000,''test refund'',gen_random_uuid(),$4)' using t,inv,pay,u;
    update public.invoices set paid_paisa=250000 where id=inv;
  end if;
  if to_regclass('public.package_purchases') is not null then
    execute 'with plan as (insert into public.package_plans(tenant_id,name,kind,service_ids,sessions,validity_days,price_paisa) values($1,''Test plan'',''package'',array[$3],2,30,900000) returning id) insert into public.package_purchases(tenant_id,branch_id,customer_id,plan_id,plan_name,kind,service_ids,sessions_total,sessions_remaining,starts_on,expires_on,price_paisa,method,reference,sold_by) select $1,$2,$4,id,''Test plan'',''package'',array[$3],2,2,$5,$5+29,900000,''cash'','''',$6 from plan' using t,b,s,c,d,u;
  end if;
  if to_regclass('public.inventory_items') is not null then
    execute 'insert into public.inventory_items(tenant_id,branch_id,sku,name,unit,reorder_level,on_hand) values($1,$2,''TEST'',''Test SKU'',''each'',5,2)' using t,b;
  end if;
  if to_regclass('public.crm_leads') is not null then
    execute 'with stage as (insert into public.crm_stages(tenant_id,name,position) values($1,''Test stage'',10) returning id) insert into public.crm_leads(tenant_id,stage_id,branch_id,name,source,value_paisa,probability,created_by) select $1,id,$2,''Test lead'',''website'',1000000,40,$3 from stage' using t,b,u;
  end if;
  if to_regclass('public.work_tasks') is not null then
    execute 'insert into public.work_tasks(tenant_id,branch_id,title,assignee_id,priority,due_at,created_by) values($1,$2,''Test overdue'',$3,''high'',now()-interval ''1 day'',$3)' using t,b,u;
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
  execute 'set local role authenticated';
  select value into n from public.analytics_report(t,d,d,null) where section='appointments' and metric='scheduled';
  if n is distinct from 2 then raise exception 'appointment totals incorrect: %',n; end if;
  select value into n from public.analytics_report(t,d,d,null) where section='finance' and group_name='Appointment payments' and metric='gross collections';
  if n is distinct from 300000 then raise exception 'collections incorrect: %',n; end if;
  select value into n from public.analytics_report(t,d,d,null) where section='customers' and metric='repeat customers in period';
  if n is distinct from 1 then raise exception 'distinct customer count incorrect: %',n; end if;
  select sum(value) into n from public.analytics_report(t,d,d,null) where section='workforce' and metric='completed service minutes';
  if n is distinct from 60 then raise exception 'provider minutes incorrect: %',n; end if;
  if to_regclass('public.payment_refunds') is not null then
    select value into n from public.analytics_report(t,d,d,null) where section='finance' and group_name='Appointment payments' and metric='refunds';
    if n is distinct from 50000 then raise exception 'refund totals incorrect: %',n; end if;
  end if;
  if to_regclass('public.package_purchases') is not null then
    select value into n from public.analytics_report(t,d,d,null) where section='finance' and group_name='Package payments' and metric='gross collections';
    if n is distinct from 900000 then raise exception 'package collections incorrect: %',n; end if;
  end if;
  if to_regclass('public.inventory_items') is not null then
    select value into n from public.analytics_report(t,d,d,null) where section='inventory' and metric='low-stock SKUs';
    if n is distinct from 1 then raise exception 'low-stock count incorrect: %',n; end if;
  end if;
  if to_regclass('public.crm_leads') is not null then
    select value into n from public.analytics_report(t,d,d,null) where section='crm' and metric='weighted pipeline';
    if n is distinct from 400000 then raise exception 'weighted pipeline incorrect: %',n; end if;
  end if;
  if to_regclass('public.work_tasks') is not null then
    select value into n from public.analytics_report(t,d,d,null) where section='tasks' and metric='overdue';
    if n is distinct from 1 then raise exception 'overdue count incorrect: %',n; end if;
  end if;
  select value into n from public.analytics_report(t,d-1,d-1,null) where section='appointments' and metric='scheduled';
  if n is distinct from 0 then raise exception 'date filter incorrect: %',n; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',manager,'role','authenticated','aal','aal2')::text,true);
  select value into n from public.analytics_report(t,d,d,null) where section='appointments' and metric='scheduled';
  if n is distinct from 1 then raise exception 'branch scoping incorrect: %',n; end if;
  begin perform public.analytics_report(t,d,d,b2); raise exception 'other branch accepted'; exception when insufficient_privilege then if sqlerrm<>'no_report_scope' then raise; end if; end;
  begin perform public.analytics_report(t,d,d+366,null); raise exception 'oversized period accepted'; exception when sqlstate 'P0001' then if sqlerrm<>'invalid_report_range' then raise; end if; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
  begin perform public.analytics_report(t,d,d,null); raise exception 'outsider accepted'; exception when insufficient_privilege then if sqlerrm<>'forbidden' then raise; end if; end;
  execute 'reset role';
  raise exception using errcode='PT999',message='rollback synthetic analytics';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic analytics' then raise; end if;
 end;
end $test$;
$verify$, 'Analytics totals, date filter, branch scope and unauthorized access');
select * from finish();
rollback;
