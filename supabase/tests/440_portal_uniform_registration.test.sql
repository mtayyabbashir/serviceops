-- SEC-PORTAL-01: portal registration does not reveal whether a typed phone number belongs to an
-- existing customer, a pending review cannot be bypassed, a record created on someone else's phone is
-- marked for staff, and the booking catalogue is only for registered customers of the business.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('a4400000-0000-0000-0000-0000000000a1', 'probe-one@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a2', 'probe-two@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a3', 'fresh@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a4', 'known@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a5', 'staff@portal-test.invalid', 'authenticated', 'authenticated', now());
insert into public.tenants (id, slug, name, industry, status) values
  ('a4400000-0000-0000-0000-00000000000a', 'portal-uniform', 'Portal uniform clinic', 'Dental Clinic', 'active');
insert into public.portal_settings (tenant_id, enabled) values ('a4400000-0000-0000-0000-00000000000a', true);
insert into public.memberships (id, tenant_id, user_id) values
  ('a4400000-0000-0000-0000-0000000000b1', 'a4400000-0000-0000-0000-00000000000a', 'a4400000-0000-0000-0000-0000000000a5');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select 'a4400000-0000-0000-0000-00000000000a', 'a4400000-0000-0000-0000-0000000000b1', id, null
    from public.roles where tenant_id is null and key = 'business_admin';
insert into public.customers (id, tenant_id, full_name, phone_e164, email) values
  ('a4400000-0000-0000-0000-0000000000c1', 'a4400000-0000-0000-0000-00000000000a', 'Ayesha Khan', '+923001112233', 'known@portal-test.invalid');

set local role authenticated;

-- A caller who types another customer's phone with a different (even look-alike) name gets the same
-- answer as for a new number.
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a1', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok($$select public.portal_catalog('portal-uniform')$$, '42501', 'forbidden',
  'the booking catalogue is refused to an authenticated account that is not a registered customer');
select is(public.portal_register('portal-uniform', E'Аyesha Khan', '+923001112233'), 'registered',
  'a phone that belongs to an existing customer does not change the answer (look-alike name)');
select is(public.portal_dashboard('portal-uniform')->'profile'->>'name', E'Аyesha Khan',
  'the caller gets their own new record, not the existing customer''s');
select is(jsonb_array_length(public.portal_dashboard('portal-uniform')->'appointments'), 0, 'and none of its history');
select ok(jsonb_typeof(public.portal_catalog('portal-uniform')) = 'object',
  'the catalogue is available once registered');

select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a3', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', 'Fresh Person', '+923009998877'), 'registered',
  'a new phone gets the same answer');

-- The full phone + name pair (the unique key) still routes to staff review instead of creating a duplicate.
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a2', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', E'ayesha 　 KHAN', '+923001112233'), 'review_required',
  'the same phone and name pair goes to staff review (case and spacing ignored)');
select is(public.portal_dashboard('portal-uniform')->>'registered', 'false', 'review grants no access');
select throws_ok($$select public.portal_catalog('portal-uniform')$$, '42501', 'forbidden',
  'nor the catalogue');
select is(public.portal_register('portal-uniform', 'Mallory Other', '+923007776655'), 'review_required',
  'a caller with a pending review cannot get around it with other details');

-- The caller's own verified email matching a record goes to review (proved ownership of that email).
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a4', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', 'Ayesha K', '+923005554433'), 'review_required',
  'a record with the caller''s verified email goes to staff review');

-- Staff see which record is the unverified portal one.
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a5', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(
  $$select full_name from public.search_customers('a4400000-0000-0000-0000-00000000000a', '+923001112233') order by 1$$,
  array['Ayesha Khan', E'Аyesha Khan (portal, phone not verified)'],
  'staff phone search marks the portal record on a shared, unverified phone');
reset role;

select is((select row(full_name, email::text, tags)::text from public.customers
            where id = 'a4400000-0000-0000-0000-0000000000c1'),
  row('Ayesha Khan', 'known@portal-test.invalid', '{}'::text[])::text, 'the existing customer is untouched');
select is((select tags from public.customers c join public.portal_accounts a on a.customer_id = c.id
            where a.user_id = 'a4400000-0000-0000-0000-0000000000a1'),
  array['portal: unverified phone'], 'the record on a shared phone is tagged for staff');
select is((select tags from public.customers c join public.portal_accounts a on a.customer_id = c.id
            where a.user_id = 'a4400000-0000-0000-0000-0000000000a3'),
  '{}'::text[], 'a record on a new phone is not tagged');
select is((select count(*)::int from public.portal_link_requests
            where tenant_id = 'a4400000-0000-0000-0000-00000000000a' and user_id = 'a4400000-0000-0000-0000-0000000000a1'), 0,
  'a phone-only match creates no review request');
select is((select count(*)::int from public.customers where tenant_id = 'a4400000-0000-0000-0000-00000000000a'), 3,
  'only the two registrations created records');

select * from finish();
rollback;
