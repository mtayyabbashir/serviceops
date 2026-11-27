-- FEAT-014 first-pass schema and privilege safety checks. Stateful booking tests follow in review.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);
select has_table('public','appointments','appointments exists');
select has_table('public','appointment_resources','resource allocation exists');
select col_is_pk('public','appointments','id','appointment has a primary key');
select col_is_pk('public','appointment_resources',array['appointment_id','resource_id'],'allocation uses composite key');
select ok((select relrowsecurity from pg_class where oid='public.appointments'::regclass),'appointments have RLS');
select ok((select relrowsecurity from pg_class where oid='public.appointment_resources'::regclass),'allocations have RLS');
select has_function('public','create_appointment',array['uuid','uuid','uuid','uuid','uuid','timestamp with time zone','text','text'],'atomic booking RPC exists');
select has_function('public','change_appointment_status',array['uuid','text','integer'],'status state machine exists');
select is((select count(*)::int from information_schema.role_table_grants
 where table_schema='public' and table_name='appointments' and grantee='authenticated' and privilege_type in ('INSERT','UPDATE','DELETE')),0,'API user has no direct appointment writes');
select is((select count(*)::int from information_schema.role_table_grants
 where table_schema='public' and table_name='appointment_resources' and grantee='authenticated' and privilege_type in ('INSERT','UPDATE','DELETE')),0,'API user has no direct allocation writes');
select ok((select count(*)>0 from pg_constraint where conrelid='public.appointments'::regclass and contype='x'),'provider intervals have exclusion constraint');
select ok((select count(*)>0 from pg_constraint where conrelid='public.appointments'::regclass and conname='appointments_customer_fk'),'booking references same-tenant customer');
select ok((select count(*)>0 from pg_constraint where conrelid='public.appointments'::regclass and conname='appointments_staff_fk'),'booking references same-tenant staff');
select ok((select count(*)>0 from pg_policies where schemaname='public' and tablename='appointments' and policyname='appointments_mfa'),'booking reads have MFA restriction');
select ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id=rp.role_id where r.tenant_id is null and r.key='mobile_booking_agent' and rp.permission_code='appointment.view'), 'mobile booking agent cannot browse appointments');
select * from finish();
rollback;
