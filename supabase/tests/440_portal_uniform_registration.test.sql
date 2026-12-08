-- SEC-PORTAL-01: portal registration does not reveal whether a typed phone number belongs to an
-- existing customer, and the booking catalogue is only for registered customers of the business.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('a4400000-0000-0000-0000-0000000000a1', 'probe-one@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a2', 'probe-two@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a3', 'fresh@portal-test.invalid', 'authenticated', 'authenticated', now()),
  ('a4400000-0000-0000-0000-0000000000a4', 'known@portal-test.invalid', 'authenticated', 'authenticated', now());
insert into public.tenants (id, slug, name, industry, status) values
  ('a4400000-0000-0000-0000-00000000000a', 'portal-uniform', 'Portal uniform clinic', 'Dental Clinic', 'active');
insert into public.portal_settings (tenant_id, enabled) values ('a4400000-0000-0000-0000-00000000000a', true);
insert into public.customers (id, tenant_id, full_name, phone_e164, email) values
  ('a4400000-0000-0000-0000-0000000000c1', 'a4400000-0000-0000-0000-00000000000a', 'Ayesha Khan', '+923001112233', 'known@portal-test.invalid');

set local role authenticated;

-- A caller who types another customer's phone with a different name gets the same answer as a new number.
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a1', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok($$select public.portal_catalog('portal-uniform')$$, '42501', 'forbidden',
  'the booking catalogue is refused to an authenticated account that is not a registered customer');
select is(public.portal_register('portal-uniform', 'Someone Else', '+923001112233'), 'registered',
  'a phone that belongs to an existing customer does not change the answer');
select is(public.portal_dashboard('portal-uniform')->'profile'->>'name', 'Someone Else',
  'the caller gets their own new record, not the existing customer''s');
select ok(jsonb_typeof(public.portal_catalog('portal-uniform')) = 'object',
  'the catalogue is available once registered');

select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a3', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', 'Fresh Person', '+923009998877'), 'registered',
  'a new phone gets the same answer');

-- The full phone + name pair (the unique key) still routes to staff review instead of creating a duplicate.
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a2', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', 'ayesha   KHAN', '+923001112233'), 'review_required',
  'the same phone and name pair goes to staff review');
select is(public.portal_dashboard('portal-uniform')->>'registered', 'false', 'review grants no access');

-- The caller's own verified email matching a record goes to review (proved ownership of that email).
select set_config('request.jwt.claims', json_build_object('sub', 'a4400000-0000-0000-0000-0000000000a4', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.portal_register('portal-uniform', 'Ayesha K', '+923005554433'), 'review_required',
  'a record with the caller''s verified email goes to staff review');
reset role;

select is((select count(*)::int from public.customers where tenant_id = 'a4400000-0000-0000-0000-00000000000a'
           and phone_e164 = '+923001112233'), 2,
  'the existing customer is untouched and the new caller has a separate record');

select * from finish();
rollback;
