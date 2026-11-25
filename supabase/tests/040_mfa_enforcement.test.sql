-- FEAT-003 review B1/B3, D-07: two-step verification enforced in the database.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email, aud, role) values
  ('c1000000-0000-0000-0000-000000000001', 'mfa.enrolled@test.local', 'authenticated', 'authenticated'),
  ('c1000000-0000-0000-0000-000000000002', 'admin.nofactor@test.local', 'authenticated', 'authenticated'),
  ('c1000000-0000-0000-0000-000000000003', 'recep.nofactor@test.local', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('c5000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'Test authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values ('c2000000-0000-0000-0000-00000000000a', 'mfa-tenant', 'MFA Tenant', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values ('c3000000-0000-0000-0000-0000000000a1', 'c2000000-0000-0000-0000-00000000000a', 'MFA One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('c4000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000001'),
  ('c4000000-0000-0000-0000-000000000002', 'c2000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000002'),
  ('c4000000-0000-0000-0000-000000000003', 'c2000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000003');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('c4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('c4000000-0000-0000-0000-000000000002', 'business_admin', null),
               ('c4000000-0000-0000-0000-000000000003', 'receptionist', 'c3000000-0000-0000-0000-0000000000a1')) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

-- B3: enrolled person, session aal1 (password only) -------------------------------------------
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is((select count(*)::int from public.tenants) + (select count(*)::int from public.branches) + (select count(*)::int from public.memberships) + (select count(*)::int from public.profiles), 0,
  'B3: an MFA-enrolled person at aal1 sees no tenants, branches, memberships or profiles (not even their own)');
select is((select count(*)::int from public.my_workspaces()), 0, 'B3: my_workspaces is empty before the second step');
select is((select count(*)::int from public.my_permissions('c2000000-0000-0000-0000-00000000000a')), 0, 'B3: my_permissions is empty before the second step');
select is((select row(aal, has_verified_factor, mfa_setup_required)::text from public.my_assurance('c2000000-0000-0000-0000-00000000000a')),
  '(aal1,t,f)', 'B1: my_assurance reports aal1 with a verified factor (from the database, not the cookie)');
select is_empty($$update public.profiles set first_name = 'X' where id = 'c1000000-0000-0000-0000-000000000001' returning 1$$,
  'B3: writes are refused too: an aal1 session cannot update even its own profile');

-- Same person after the second step (aal2) ------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from public.tenants), 1, 'after the second step (aal2) the tenant is visible');
select is((select count(*)::int from public.my_workspaces()), 1, 'my_workspaces lists the tenant at aal2');
select lives_ok($$update public.profiles set first_name = 'Verified' where id = 'c1000000-0000-0000-0000-000000000001'$$, 'aal2 session can update its own profile');

-- People without an authenticator are unaffected while admin MFA is not required ---------------
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}', true);
select ok(private.has_permission('c2000000-0000-0000-0000-00000000000a', 'branch.manage'), 'admin without a factor keeps high privileges while the requirement is off');
select is((select mfa_setup_required from public.my_assurance('c2000000-0000-0000-0000-00000000000a')), false, 'no setup required while the requirement is off');

-- D-07 on ------------------------------------------------------------------------------------------
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
set local role authenticated;
select ok(not private.has_permission('c2000000-0000-0000-0000-00000000000a', 'branch.manage'), 'D-07: high-privilege permissions do not apply at aal1');
select ok(private.has_permission('c2000000-0000-0000-0000-00000000000a', 'appointment.view'), 'D-07: ordinary permissions still apply at aal1');
select is((select count(*)::int from public.my_permissions('c2000000-0000-0000-0000-00000000000a') c join public.permissions p on p.code = c where p.is_high_privilege), 0,
  'D-07: my_permissions omits high-privilege codes at aal1');
select throws_ok($$insert into public.branches (tenant_id, name, city) values ('c2000000-0000-0000-0000-00000000000a', 'Not Yet', 'Lahore')$$, '42501', null,
  'D-07: a high-privilege write (branch.manage) is refused at aal1 by RLS');
select is((select mfa_setup_required from public.my_assurance('c2000000-0000-0000-0000-00000000000a')), true, 'D-07: setup is required for a high-privilege role without a factor');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-000000000003","role":"authenticated","aal":"aal1"}', true);
select is((select mfa_setup_required from public.my_assurance('c2000000-0000-0000-0000-00000000000a')), false, 'D-07: ordinary roles are not required to set up MFA');
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}', true);
select ok(private.has_permission('c2000000-0000-0000-0000-00000000000a', 'branch.manage'), 'D-07: high privileges apply in an aal2 session');

-- Server-only functions and settings ---------------------------------------------------------------
select throws_ok($$select public.rate_limit_reset('x')$$, '42501', null, 'users cannot reset rate limits');
select throws_ok($$select * from private.app_settings$$, '42501', null, 'users cannot read or change security settings');
reset role;
set local role service_role;
select public.record_audit_event('auth.login', 'failure', null, null, '{"test":"ip"}', null, '203.0.113.9');
select is((select ip::text from public.audit_events where metadata ->> 'test' = 'ip' order by id desc limit 1),
  '203.0.113.9/32', 'm3: auth audit events record the client IP');
reset role;
select * from finish();
rollback;
