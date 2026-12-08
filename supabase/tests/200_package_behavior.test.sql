begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
-- Synthetic behavioral test. All test rows are rolled back by the subtransaction.
do $test$
declare
  u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  m uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
  ap uuid:=gen_random_uuid(); ap2 uuid:=gen_random_uuid();
  plan_id uuid; purchase_id uuid; refunded_id uuid; renewed_id uuid; request_key uuid:=gen_random_uuid(); use_id uuid;
  payload jsonb; report record; start_at timestamptz:=now()+interval '1 minute'; -- today: check-in is only allowed on the booking's day
begin
  begin
    insert into auth.users(id,email,aud,role) values(u,u::text||'@package-test.invalid','authenticated','authenticated'),
      (outsider,outsider::text||'@package-test.invalid','authenticated','authenticated');
    insert into public.tenants(id,slug,name,industry,status) values(t,'package-test-'||left(t::text,8),'Package test','Dental Clinic','active');
    insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active');
    insert into public.memberships(id,tenant_id,user_id) values(m,t,u);
    insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
      select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
    insert into public.customers(id,tenant_id,full_name,phone_e164) values(c,t,'Synthetic customer','+923001234567');
    insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
    insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values(s,t,cat,'Test service',30,500000);
    insert into public.staff_profiles(id,tenant_id,display_name) values(staff,t,'Synthetic provider');
    insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status,source)
      values(ap,t,b,c,s,staff,start_at,start_at+interval '30 minutes',start_at,start_at+interval '30 minutes',500000,'confirmed','reception'),
      (ap2,t,b,c,s,staff,start_at+interval '1 hour',start_at+interval '90 minutes',start_at+interval '1 hour',start_at+interval '90 minutes',500000,'confirmed','reception');
    perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal2')::text,true);
    execute 'set local role authenticated';
    plan_id:=public.package_command(t,gen_random_uuid(),jsonb_build_object('op','create','name','Test membership','kind','membership','serviceIds',jsonb_build_array(s),'sessions',2,'days',30,'pricePaisa',900000));
    payload:=jsonb_build_object('op','sell','planId',plan_id,'version',1,'branchId',b,'customerId',c,'method','cash','reference','test','confirmed',true);
    purchase_id:=public.package_command(t,request_key,payload);
    if public.package_command(t,request_key,payload)<>purchase_id or (select count(*) from public.package_purchases where tenant_id=t)<>1 then raise exception 'sale retry failed'; end if;
    use_id:=public.package_command(t,gen_random_uuid(),jsonb_build_object('op','reserve','purchaseId',purchase_id,'appointmentId',ap));
    if (select sessions_remaining from public.package_purchases where id=purchase_id)<>1 or (select status from public.invoices where appointment_id=ap)<>'void' then raise exception 'reservation failed'; end if;
    begin
      perform public.record_appointment_payment(ap,100,'cash',gen_random_uuid(),null);
      raise exception 'reserved invoice accepted payment';
    exception when sqlstate 'P0001' then if sqlerrm<>'invoice_unavailable' then raise; end if; end;
    perform public.change_appointment_status(ap,'checked_in',1);
    perform public.change_appointment_status(ap,'in_service',2);
    perform public.change_appointment_status(ap,'completed',3);
    if (select status from public.package_uses where id=use_id)<>'consumed' then raise exception 'completion failed'; end if;
    use_id:=public.package_command(t,gen_random_uuid(),jsonb_build_object('op','reserve','purchaseId',purchase_id,'appointmentId',ap2));
    perform public.change_appointment_status(ap2,'cancelled',1);
    if (select status from public.package_uses where id=use_id)<>'released' or (select sessions_remaining from public.package_purchases where id=purchase_id)<>1 or (select status from public.invoices where appointment_id=ap2)<>'void' then raise exception 'release failed'; end if;
    begin
      perform public.package_command(t,gen_random_uuid(),jsonb_build_object('op','refund','purchaseId',purchase_id,'reason','test refund','confirmed',true));
      raise exception 'used package refund accepted';
    exception when sqlstate 'P0001' then if sqlerrm<>'unused_package_refund_only' then raise; end if; end;
    refunded_id:=public.package_command(t,gen_random_uuid(),payload);
    perform public.package_command(t,gen_random_uuid(),jsonb_build_object('op','refund','purchaseId',refunded_id,'reason','test refund','confirmed',true));
    if (select status from public.package_purchases where id=refunded_id)<>'refunded' then raise exception 'refund failed'; end if;
    renewed_id:=public.package_command(t,gen_random_uuid(),payload||jsonb_build_object('op','renew','purchaseId',purchase_id));
    if (select starts_on from public.package_purchases where id=renewed_id)<>(select expires_on+1 from public.package_purchases where id=purchase_id) then raise exception 'renewal failed'; end if;
    select * into report from public.package_summary(t);
    if report.gross_paisa<>2700000 or report.refunded_paisa<>900000 or report.used_sessions<>1 then raise exception 'report mismatch'; end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
    if exists(select 1 from public.package_plans where tenant_id=t) or exists(select 1 from public.package_purchases where tenant_id=t) then raise exception 'cross tenant data leaked'; end if;
    begin
      perform public.package_command(t,gen_random_uuid(),payload);
      raise exception 'cross tenant sale accepted';
    exception when insufficient_privilege then if sqlerrm<>'forbidden' then raise; end if; end;
    execute 'reset role';
    raise exception using errcode='PT999',message='rollback synthetic package test';
  exception when sqlstate 'PT999' then
    if sqlerrm<>'rollback synthetic package test' then raise; end if;
  end;
end $test$;

$verify$, 'package sales, retry, reservation, payment block, completion, cancellation, refund, renewal, reports and tenant isolation');
select * from finish();
rollback;
