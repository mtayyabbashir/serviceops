-- FEAT-011 D11-7 / BR-WF-05: services and resources used by bookings or packages are archived/retired,
-- never hard-deleted; unused ones are still deleted.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email, aud, role) values
  ('a9600000-0000-0000-0000-000000000001', 'admin@refcount.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('a9600000-0000-0000-0000-00000000000a', 'refcount', 'Refcount', 'Salon', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a9600000-0000-0000-0000-0000000000b1', 'a9600000-0000-0000-0000-00000000000a', 'Main', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a9600000-0000-0000-0000-0000000000c1', 'a9600000-0000-0000-0000-00000000000a', 'a9600000-0000-0000-0000-000000000001');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'a9600000-0000-0000-0000-00000000000a', 'a9600000-0000-0000-0000-0000000000c1', r.id
  from public.roles r where r.tenant_id is null and r.key = 'business_admin';
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid, v integer) on commit drop;
grant all on ids to authenticated;
create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

select pg_temp.as_user('a9600000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'booked', id, version from public.save_service('a9600000-0000-0000-0000-00000000000a', null,
  'Haircut', 'Hair', null, 30, 0, 0, 150000, null, true, 'active', array['a9600000-0000-0000-0000-0000000000b1']::uuid[], null, null);
insert into ids select 'packaged', id, version from public.save_service('a9600000-0000-0000-0000-00000000000a', null,
  'Facial', 'Skin', null, 30, 0, 0, 200000, null, true, 'active', array['a9600000-0000-0000-0000-0000000000b1']::uuid[], null, null);
insert into ids select 'unused', id, version from public.save_service('a9600000-0000-0000-0000-00000000000a', null,
  'Spare', 'Hair', null, 30, 0, 0, 100000, null, true, 'active', array['a9600000-0000-0000-0000-0000000000b1']::uuid[], null, null);
insert into ids select 'chair', id, version from public.save_resource('a9600000-0000-0000-0000-00000000000a', null,
  'a9600000-0000-0000-0000-0000000000b1', 'Chair One', 'Chair', 1, 'active', null, null);
insert into ids select 'spare_chair', id, version from public.save_resource('a9600000-0000-0000-0000-00000000000a', null,
  'a9600000-0000-0000-0000-0000000000b1', 'Chair Two', 'Chair', 1, 'active', null, null);
reset role;

-- A booking uses 'booked' and 'chair'; a package plan lists 'packaged' (array, no foreign key).
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  ('a9600000-0000-0000-0000-0000000000d1', 'a9600000-0000-0000-0000-00000000000a', 'Test Customer', '+923001234567');
insert into public.staff_profiles (id, tenant_id, display_name) values
  ('a9600000-0000-0000-0000-0000000000e1', 'a9600000-0000-0000-0000-00000000000a', 'Stylist');
insert into public.appointments (id, tenant_id, branch_id, customer_id, service_id, staff_id,
    starts_at, ends_at, occupied_from, occupied_until, price_paisa)
values ('a9600000-0000-0000-0000-0000000000f1', 'a9600000-0000-0000-0000-00000000000a',
  'a9600000-0000-0000-0000-0000000000b1', 'a9600000-0000-0000-0000-0000000000d1', (select id from ids where k = 'booked'),
  'a9600000-0000-0000-0000-0000000000e1', '2030-01-01 05:00+00', '2030-01-01 05:30+00',
  '2030-01-01 05:00+00', '2030-01-01 05:30+00', 150000);
insert into public.appointment_resources (tenant_id, appointment_id, resource_id)
values ('a9600000-0000-0000-0000-00000000000a', 'a9600000-0000-0000-0000-0000000000f1', (select id from ids where k = 'chair'));
insert into public.package_plans (tenant_id, name, kind, service_ids, sessions, validity_days, price_paisa)
values ('a9600000-0000-0000-0000-00000000000a', 'Facial x5', 'package', array[(select id from ids where k = 'packaged')], 5, 90, 900000);

select is(private.service_reference_count((select id from ids where k = 'booked')), 1, 'a booking counts as a service reference');
select is(private.service_reference_count((select id from ids where k = 'packaged')), 1, 'a package plan counts as a service reference');
select is(private.resource_reference_count((select id from ids where k = 'chair')), 1, 'a booked resource counts as a reference');

select pg_temp.as_user('a9600000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.remove_service((select id from ids where k = 'booked'), (select v from ids where k = 'booked')),
  'archived', 'a booked service is archived, not deleted');
select is(public.remove_service((select id from ids where k = 'packaged'), (select v from ids where k = 'packaged')),
  'archived', 'a service in a package plan is archived, not deleted');
select is(public.remove_service((select id from ids where k = 'unused'), (select v from ids where k = 'unused')),
  'deleted', 'an unused service is still deleted');
select is(public.remove_resource((select id from ids where k = 'chair'), (select v from ids where k = 'chair')),
  'retired', 'a booked resource is retired, not deleted');
select is(public.remove_resource((select id from ids where k = 'spare_chair'), (select v from ids where k = 'spare_chair')),
  'deleted', 'an unused resource is still deleted');
reset role;

select is((select status from public.services where id = (select id from ids where k = 'booked')), 'archived',
  'the booked service row remains, archived');
select is((select count(*)::int from public.appointments where id = 'a9600000-0000-0000-0000-0000000000f1'), 1,
  'the booking is untouched');

select * from finish();
rollback;
