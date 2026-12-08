begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select lives_ok($verify$
do $test$
declare
 u uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 cat uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); cust uuid; existing uuid:=gen_random_uuid(); ap uuid; replacement uuid; k uuid:=gen_random_uuid();
 slug text:='portal-test-'||left(t::text,8); d date:=(now() at time zone 'Asia/Karachi')::date+3;
 dt timestamptz; dt2 timestamptz; p jsonb; dash jsonb; rid uuid;
begin
 begin
 insert into auth.users(id,email,aud,role,email_confirmed_at) select x,x::text||'@portal-test.invalid','authenticated','authenticated',now() from unnest(array[u,owner_id,other]) x;
 insert into public.tenants(id,slug,name,industry,status) values(t,slug,'Synthetic Portal Test','Dental Clinic','active');
 insert into public.branches(id,tenant_id,name,city,status,opens_at,closes_at) values(b,t,'Test branch','Lahore','active','09:00','17:00');
 insert into public.memberships(id,tenant_id,user_id) values(m,t,owner_id);
 insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) select t,m,id,null from public.roles where tenant_id is null and key='business_admin';
 insert into public.service_categories(id,tenant_id,name) values(cat,t,'Test category');
 insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa,online_bookable) values(s,t,cat,'Test service',30,500000,true);
 insert into public.service_branches(tenant_id,service_id,branch_id) values(t,s,b);
 insert into public.staff_profiles(id,tenant_id,display_name,bookable) values(staff,t,'Test provider',true);
 insert into public.staff_branches(tenant_id,staff_id,branch_id) values(t,staff,b);
 insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at) values(t,staff,b,extract(isodow from d)::smallint,'09:00','17:00');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 perform public.portal_admin(t,'{"op":"settings","enabled":true}');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','aal','aal1')::text,true);
 if public.portal_register(slug,'Synthetic customer','+923001234567')<>'registered' then raise exception 'register failed'; end if;
 dash:=public.portal_dashboard(slug);
 if dash->>'registered'<>'true' then raise exception 'dashboard failed'; end if;
 select min(starts_at) into dt from public.portal_slots(slug,b,s,staff,d);
 if dt is null then raise exception 'no slots'; end if;
 p:=jsonb_build_object('op','book','branchId',b,'serviceId',s,'staffId',staff,'startsAt',dt);
 ap:=public.portal_command(slug,k,p);
 if public.portal_command(slug,k,p)<>ap then raise exception 'retry failed'; end if;
 if exists(select 1 from public.portal_slots(slug,b,s,staff,d) where starts_at=dt) then raise exception 'occupied slot exposed'; end if;
 begin perform public.portal_command(slug,gen_random_uuid(),p); raise exception 'overlap accepted'; exception when sqlstate 'P0001' then if sqlerrm<>'staff_conflict' then raise; end if; end;
 select min(starts_at) into dt2 from public.portal_slots(slug,b,s,staff,d);
 replacement:=public.portal_command(slug,gen_random_uuid(),jsonb_build_object('op','reschedule','appointmentId',ap,'version',1,'startsAt',dt2));
 dash:=public.portal_dashboard(slug);
 if jsonb_array_length(dash->'appointments')<>2 or jsonb_array_length(dash->'invoices')<>2 then raise exception 'history failed'; end if;
 perform public.portal_command(slug,gen_random_uuid(),jsonb_build_object('op','cancel','appointmentId',replacement,'version',1));
 dash:=public.portal_dashboard(slug);
 if exists(select 1 from jsonb_array_elements(dash->'invoices') i where i->>'status'<>'void') then raise exception 'void invoices failed'; end if;
 perform public.portal_command(slug,gen_random_uuid(),'{"op":"profile","name":"Updated customer"}');
 if public.portal_dashboard(slug)->'profile'->>'name'<>'Updated customer' then raise exception 'profile failed'; end if;
 execute 'reset role';
 if not public.portal_auth_eligible(slug,u::text||'@portal-test.invalid','recovery') then raise exception 'customer recovery eligibility failed'; end if;
 if public.portal_auth_eligible(slug,owner_id::text||'@portal-test.invalid','recovery') or public.portal_auth_eligible(slug,owner_id::text||'@portal-test.invalid','signup') then raise exception 'staff identity accepted'; end if;
 execute 'set local role authenticated';
 execute 'reset role';
 -- A business record already carries this caller's verified email (SEC-PORTAL-01: email, not phone, routes to review).
 insert into public.customers(id,tenant_id,full_name,phone_e164,email) values(existing,t,'Existing customer','+923001234568',other::text||'@portal-test.invalid');
 execute 'set local role authenticated';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'role','authenticated','aal','aal1')::text,true);
 if public.portal_register(slug,'Other customer','+923001234567')<>'review_required' then raise exception 'existing identity claimed'; end if;
 if public.portal_dashboard(slug)->>'registered'<>'false' then raise exception 'history leaked'; end if;
 begin perform public.portal_command(slug,gen_random_uuid(),jsonb_build_object('op','cancel','appointmentId',ap,'version',2)); raise exception 'other customer access accepted'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 -- An existing customer cannot gain history before an independent staff identity review.
 update public.portal_link_requests set phone='+923001234568' where tenant_id=t and user_id=other;
 select id into rid from public.portal_link_requests where tenant_id=t and user_id=other;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 perform public.portal_admin(t,jsonb_build_object('op','approve','requestId',rid,'customerId',existing,'verified',true));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other,'role','authenticated','aal','aal1')::text,true);
 if public.portal_dashboard(slug)->'profile'->>'name'<>'Existing customer' or jsonb_array_length(public.portal_dashboard(slug)->'appointments')<>0 then raise exception 'approved identity or record scope failed'; end if;
 execute 'reset role';
 if exists(select 1 from public.memberships where tenant_id=t and user_id=u) then raise exception 'customer gained staff membership'; end if;
 select customer_id into cust from public.portal_accounts where tenant_id=t and user_id=u;
 if not exists(select 1 from public.customers where tenant_id=t and id=cust) then raise exception 'missing linked customer'; end if;
 raise exception using errcode='PT999',message='rollback synthetic portal';
 exception when sqlstate 'PT999' then if sqlerrm<>'rollback synthetic portal' then raise; end if;
 end;
end $test$;
$verify$, 'Verified customer registration, availability, idempotent booking, cancellation, reschedule and ownership');
select * from finish();
rollback;
