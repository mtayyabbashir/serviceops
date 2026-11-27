-- FEAT-014 authorization and allocation tests with synthetic data only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
insert into auth.users(id,email,aud,role) values
 ('b1400000-0000-4000-8000-000000000001','a@booking.test','authenticated','authenticated'),
 ('b1400000-0000-4000-8000-000000000002','b@booking.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('b1410000-0000-4000-8000-000000000001','test-booking-x','Booking X','Dental Clinic','active'),
 ('b1410000-0000-4000-8000-000000000002','test-booking-y','Booking Y','Dental Clinic','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('b1420000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','Booking branch','Lahore','09:00','20:00');
insert into public.memberships(id,tenant_id,user_id) values
 ('b1430000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','b1400000-0000-4000-8000-000000000001'),
 ('b1430000-0000-4000-8000-000000000002','b1410000-0000-4000-8000-000000000002','b1400000-0000-4000-8000-000000000002');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select m.tenant_id,m.id,r.id,null from public.memberships m
join public.roles r on r.tenant_id is null and r.key='business_admin'
where m.id in ('b1430000-0000-4000-8000-000000000001','b1430000-0000-4000-8000-000000000002');
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';
insert into public.customers(id,tenant_id,full_name,phone_e164) values
 ('b1440000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','Test Customer','+923001119999'),
 ('b1440000-0000-4000-8000-000000000002','b1410000-0000-4000-8000-000000000002','Other Customer','+923001119998');
insert into public.service_categories(id,tenant_id,name) values
 ('b1450000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','Dental');
insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values
 ('b1460000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','b1450000-0000-4000-8000-000000000001','Dental session',30,500000);
insert into public.service_branches(tenant_id,service_id,branch_id) values
 ('b1410000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001');
insert into public.staff_profiles(id,tenant_id,display_name) values
 ('b1470000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','Dr Test One'),
 ('b1470000-0000-4000-8000-000000000002','b1410000-0000-4000-8000-000000000001','Dr Test Two');
insert into public.staff_branches(tenant_id,staff_id,branch_id) values
 ('b1410000-0000-4000-8000-000000000001','b1470000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001'),
 ('b1410000-0000-4000-8000-000000000001','b1470000-0000-4000-8000-000000000002','b1420000-0000-4000-8000-000000000001');
insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at)
select 'b1410000-0000-4000-8000-000000000001',s.id,
 'b1420000-0000-4000-8000-000000000001',d,'09:00','18:00'
from public.staff_profiles s cross join generate_series(1,7) d
where s.id in ('b1470000-0000-4000-8000-000000000001','b1470000-0000-4000-8000-000000000002');
insert into public.resource_types(id,tenant_id,name) values
 ('b1480000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','Dental chair');
insert into public.resources(id,tenant_id,branch_id,resource_type_id,name,capacity) values
 ('b1490000-0000-4000-8000-000000000001','b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001','b1480000-0000-4000-8000-000000000001','Chair One',1);
insert into public.service_resource_requirements(tenant_id,service_id,resource_type_id,quantity)
 values('b1410000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001','b1480000-0000-4000-8000-000000000001',1);

create function pg_temp.as_user(p_sub text) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_sub,'role','authenticated','aal','aal1')::text,true);
$$;
create function pg_temp.at_time(p_hour int) returns timestamptz language sql stable as $$
 select (((now() at time zone 'Asia/Karachi')::date + 10)::timestamp + make_interval(hours=>p_hour)) at time zone 'Asia/Karachi';
$$;
grant execute on function pg_temp.as_user(text),pg_temp.at_time(int) to authenticated;

select ok(not has_function_privilege('anon','public.create_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text)','EXECUTE'),'anonymous cannot call booking');
select ok((select relrowsecurity from pg_class where oid='public.appointments'::regclass),'booking table has RLS');
set local role authenticated;
select pg_temp.as_user('b1400000-0000-4000-8000-000000000002');
select throws_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000001',pg_temp.at_time(10),'reception','')$$,
 'P0001','forbidden','cross-tenant booking refused');
select pg_temp.as_user('b1400000-0000-4000-8000-000000000001');
select lives_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000001',pg_temp.at_time(10),'reception','')$$,
 'first booking succeeds with roster and chair');
select throws_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000001',pg_temp.at_time(10),'reception','')$$,
 'P0001','staff_conflict','second overlapping booking for same provider refused');
select throws_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000002',pg_temp.at_time(10),'reception','')$$,
 'P0001','resource_conflict','second provider cannot double-book chair');
select lives_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000002',pg_temp.at_time(11),'reception','')$$,
 'non-overlapping second slot succeeds');
select is((select count(*)::int from public.appointments where tenant_id='b1410000-0000-4000-8000-000000000001'),2,'two bookings saved in tenant');
select is((select count(*)::int from public.appointment_resources where tenant_id='b1410000-0000-4000-8000-000000000001'),2,'each booking has one resource allocation');
select throws_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000002','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000001',pg_temp.at_time(12),'reception','')$$,
 'P0001','invalid_assignment','customer from another business refused');
select throws_ok($$select public.create_appointment(
 'b1410000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001',
 'b1440000-0000-4000-8000-000000000001','b1460000-0000-4000-8000-000000000001',
 'b1470000-0000-4000-8000-000000000001',pg_temp.at_time(21),'reception','')$$,
 'P0001','outside_branch_hours','after-hours booking refused');
select is((select count(*)::int from public.audit_events where action='appointment.created' and tenant_id='b1410000-0000-4000-8000-000000000001'),2,'successful bookings audited');
select * from finish();
rollback;
