-- UI audit 2026-12-08: the activity log names portal customers instead of "Former member".
-- audit_customer_actor_names: audit.view (aal2) in that tenant, only the ids passed, the name only with
-- customer.view, never a staff member, never another tenant's customer.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, aud, role) values
  ('a4500000-0000-0000-0000-0000000000a1', 'admin@acn.invalid', 'authenticated', 'authenticated'),
  ('a4500000-0000-0000-0000-0000000000a2', 'auditor@acn.invalid', 'authenticated', 'authenticated'),
  ('a4500000-0000-0000-0000-0000000000a3', 'customer@acn.invalid', 'authenticated', 'authenticated'),
  ('a4500000-0000-0000-0000-0000000000a4', 'other@acn.invalid', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  ('a4500000-0000-0000-0000-0000000000f1', 'a4500000-0000-0000-0000-0000000000a1', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP'),
  ('a4500000-0000-0000-0000-0000000000f2', 'a4500000-0000-0000-0000-0000000000a2', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('a4500000-0000-0000-0000-00000000000a', 'acn-a', 'ACN A', 'Dental Clinic', 'active'),
  ('a4500000-0000-0000-0000-00000000000b', 'acn-b', 'ACN B', 'Dental Clinic', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a4500000-0000-0000-0000-0000000000b1', 'a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000a1'),
  ('a4500000-0000-0000-0000-0000000000b2', 'a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000a2');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select 'a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000b1', id, null
    from public.roles where tenant_id is null and key = 'business_admin';
-- An auditor: audit.view without customer.view.
insert into public.roles (id, tenant_id, name, scope) values
  ('a4500000-0000-0000-0000-0000000000c1', 'a4500000-0000-0000-0000-00000000000a', 'Auditor', 'organization');
insert into public.role_permissions (role_id, permission_code) values ('a4500000-0000-0000-0000-0000000000c1', 'audit.view');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id) values
  ('a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000b2', 'a4500000-0000-0000-0000-0000000000c1', null);
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  ('a4500000-0000-0000-0000-0000000000d1', 'a4500000-0000-0000-0000-00000000000a', 'Sara Customer', '+923001234001'),
  ('a4500000-0000-0000-0000-0000000000d2', 'a4500000-0000-0000-0000-00000000000b', 'Bilal Elsewhere', '+923001234002'),
  ('a4500000-0000-0000-0000-0000000000d3', 'a4500000-0000-0000-0000-00000000000a', 'Staff As Customer', '+923001234003');
insert into public.portal_accounts (tenant_id, user_id, customer_id, verified_email) values
  ('a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000a3', 'a4500000-0000-0000-0000-0000000000d1', 'customer@acn.invalid'),
  ('a4500000-0000-0000-0000-00000000000b', 'a4500000-0000-0000-0000-0000000000a4', 'a4500000-0000-0000-0000-0000000000d2', 'other@acn.invalid'),
  -- A staff member who is also a customer stays a member in the log.
  ('a4500000-0000-0000-0000-00000000000a', 'a4500000-0000-0000-0000-0000000000a2', 'a4500000-0000-0000-0000-0000000000d3', 'auditor@acn.invalid');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', 'a4500000-0000-0000-0000-0000000000a1', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(
  $$select display_name from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
      array['a4500000-0000-0000-0000-0000000000a3', 'a4500000-0000-0000-0000-0000000000a4', 'a4500000-0000-0000-0000-0000000000a2']::uuid[])$$,
  array['Sara Customer (online customer)'],
  'an admin sees the name of their own portal customer, not another tenant''s, and not a member');
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a', null)), 0,
  'no list without ids');
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000b',
  array['a4500000-0000-0000-0000-0000000000a4']::uuid[])), 0, 'nothing for a tenant the caller cannot audit');
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
  array['a4500000-0000-0000-0000-0000000000a3']::uuid[] || (select array_agg(gen_random_uuid()) from generate_series(1, 1000)))), 0,
  'more than 1000 ids: nothing, even for a real customer among them');
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
  array['a4500000-0000-0000-0000-0000000000a3']::uuid[] || (select array_agg(gen_random_uuid()) from generate_series(1, 999)))), 1,
  '1000 ids are answered');

select set_config('request.jwt.claims', json_build_object('sub', 'a4500000-0000-0000-0000-0000000000a1', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
  array['a4500000-0000-0000-0000-0000000000a3']::uuid[])), 0, 'audit.view needs the second sign-in step');

select set_config('request.jwt.claims', json_build_object('sub', 'a4500000-0000-0000-0000-0000000000a2', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(
  $$select display_name from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
      array['a4500000-0000-0000-0000-0000000000a3']::uuid[])$$,
  array['Online customer'], 'without customer.view the customer is not named');

select set_config('request.jwt.claims', json_build_object('sub', 'a4500000-0000-0000-0000-0000000000a3', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is((select count(*)::int from public.audit_customer_actor_names('a4500000-0000-0000-0000-00000000000a',
  array['a4500000-0000-0000-0000-0000000000a3']::uuid[])), 0, 'a customer cannot use it');
reset role;

select is(has_function_privilege('anon', 'public.audit_customer_actor_names(uuid, uuid[])', 'execute'), false, 'not for anon');

select * from finish();
rollback;
