begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
<<fixture>>
declare
 admin_id uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 slug text:='billing-test-'||left(t::text,8); k uuid:=gen_random_uuid(); payload jsonb; invoice_id uuid; payment_id uuid; n int; ver int; plan_ver int;
begin
 begin
 insert into auth.users(id,email,aud,role) select x,x::text||'@saas-test.invalid','authenticated','authenticated' from unnest(array[admin_id,owner_id,outsider]) x;
 insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values(gen_random_uuid(),admin_id,'totp','verified',now(),now()),(gen_random_uuid(),owner_id,'totp','verified',now(),now());
 insert into public.platform_admins(user_id) values(admin_id);
 insert into public.tenants(id,slug,name,industry,status) values(t,slug,'Synthetic billing test','Dental Clinic','trial');
 insert into public.branches(id,tenant_id,name,city,status) values(b,t,'Test branch','Lahore','active');
 insert into public.memberships(id,tenant_id,user_id) values(m,t,owner_id);
 insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
 select coalesce((select version from public.saas_plans where code='starter'),0) into plan_ver;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 payload:=jsonb_build_object('op','plan_save','code','starter','name','Synthetic starter','monthlyPaisa',490000,'annualPaisa',4900000,'branchLimit',1,'memberLimit',2,'staffLimit',2,'bookingLimit',100,'features',jsonb_build_array('tasks'),'active',true,'version',plan_ver);
 perform public.saas_admin_command(gen_random_uuid(),payload);
 perform public.saas_admin_command(k,jsonb_build_object('op','enroll','tenantId',t,'plan','starter','cycle','monthly','trialDays',14));
 if (select state from public.saas_subscriptions where tenant_id=t)<>'trial' then raise exception 'trial failed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','aal','aal2')::text,true);
 if public.saas_owner_view(slug)->>'managed'<>'true' then raise exception 'owner view failed'; end if;
 if private.has_permission(t,'lead.manage') then raise exception 'disabled feature granted'; end if;
 if not private.has_permission(t,'task.manage') then raise exception 'enabled feature denied'; end if;
 begin perform public.saas_admin_command(gen_random_uuid(),payload); raise exception 'owner can edit plan'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 begin insert into public.branches(tenant_id,name,city,status) values(t,'Extra branch','Lahore','active'); raise exception 'quota bypass'; exception when sqlstate 'P0001' then if sqlerrm<>'subscription_limit_reached' then raise; end if; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 invoice_id:=public.saas_admin_command(gen_random_uuid(),jsonb_build_object('op','issue','tenantId',t,'version',1));
 if (select amount_paisa from public.saas_invoices where id=fixture.invoice_id)<>490000 then raise exception 'invoice price incorrect'; end if;
 k:=gen_random_uuid();payload:=jsonb_build_object('op','settle','tenantId',t,'version',1,'invoiceId',invoice_id,'amountPaisa',490000,'method','bank_transfer','reference','synthetic-'||t::text,'confirmed',true);
 payment_id:=public.saas_admin_command(k,payload);
 if public.saas_admin_command(k,payload)<>payment_id then raise exception 'idempotent settlement failed'; end if;
 if (select state from public.saas_subscriptions where tenant_id=t)<>'active' or (select status from public.saas_invoices where id=fixture.invoice_id)<>'paid' then raise exception 'activation failed'; end if;
 execute 'reset role';
 update public.saas_subscriptions set period_start=now()-interval '40 days',period_end=now()-interval '1 day',grace_until=now()+interval '6 days' where tenant_id=t;
 perform public.saas_tick(25);
 if (select state from public.saas_subscriptions where tenant_id=t)<>'past_due' or not exists(select 1 from public.saas_invoices where tenant_id=t and status='open') then raise exception 'renewal generation failed'; end if;
 update public.saas_subscriptions set grace_until=now()-interval '1 hour' where tenant_id=t;
 perform public.saas_tick(25);
 if (select status from public.tenants where id=t)<>'suspended' or (select state from public.saas_subscriptions where tenant_id=t)<>'expired' then raise exception 'expiry failed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 if public.saas_owner_view(slug)->>'managed'<>'true' then raise exception 'suspended owner billing access failed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','aal','aal2')::text,true);
 if exists(select 1 from public.saas_invoices where tenant_id=t) then raise exception 'outsider invoice leak'; end if;
 begin perform public.saas_owner_view(slug); raise exception 'outsider owner view accepted'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 select id into invoice_id from public.saas_invoices where tenant_id=t and status='open';
 select version into ver from public.saas_subscriptions where tenant_id=t;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 perform public.saas_admin_command(gen_random_uuid(),jsonb_build_object('op','settle','tenantId',t,'version',ver,'invoiceId',invoice_id,'amountPaisa',490000,'method','bank_transfer','reference','synthetic-renewal-'||t::text,'confirmed',true));
 execute 'reset role';
 if (select status from public.tenants where id=t)<>'active' then raise exception 'paid renewal did not reactivate'; end if;
 if (select count(*) from public.saas_payments where tenant_id=t)<>2 then raise exception 'payment ledger mismatch'; end if;
 raise exception using errcode='PT999',message='rollback synthetic billing';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic billing' then raise; end if;
 end;
end $test$;
$verify$, 'SaaS trial, entitlements, quota, payment, renewal, expiry, reactivation and tenant isolation');
select * from finish();
rollback;
