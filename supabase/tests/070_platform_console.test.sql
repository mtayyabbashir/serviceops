-- FEAT-008a: platform bootstrap, directory and tenant plan/status changes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, email, aud, role) values
  ('f1000000-0000-0000-0000-000000000001', 'platform.p@test.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000002', 'owner.p@test.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000003', 'newadmin.p@test.local', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('f5000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.profiles (id, first_name, last_name) values ('f1000000-0000-0000-0000-000000000002', 'Ayesha', 'Khan')
on conflict (id) do update set first_name = excluded.first_name, last_name = excluded.last_name;
insert into public.tenants (id, slug, name, industry, status, plan) values
  ('f2000000-0000-0000-0000-00000000000a', 'platform-p', 'Platform P Clinic', 'Dental Clinic', 'trial', 'starter');
insert into public.branches (id, tenant_id, name, city) values
  ('f3000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', 'P One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('f4000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'f2000000-0000-0000-0000-00000000000a', 'f4000000-0000-0000-0000-000000000002', id from public.roles where tenant_id is null and key = 'business_admin';
delete from private.rate_limits;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

-- Bootstrap (AC-008-01/02) -------------------------------------------------------------------------
select throws_ok($$select public.bootstrap_platform_admin('f1000000-0000-0000-0000-000000000001')$$,
  'P0001', 'platform_admin_exists', 'AC-008-02: refused while an active platform admin exists (seed)');
update public.platform_admins set revoked_at = now() where revoked_at is null;
select lives_ok($$select public.bootstrap_platform_admin('f1000000-0000-0000-0000-000000000001')$$,
  'AC-008-01: first platform admin is granted when none is active');
select is((select count(*)::int from public.platform_admins where revoked_at is null), 1, 'exactly one active platform admin after bootstrap');
select is((select count(*)::int from public.audit_events where action = 'platform.admin.bootstrapped'
            and resource_id = 'f1000000-0000-0000-0000-000000000001' and actor_type = 'system'), 1, 'AC-008-01: bootstrap audited');
select throws_ok($$select public.bootstrap_platform_admin('f1000000-0000-0000-0000-000000000003')$$,
  'P0001', 'platform_admin_exists', 'AC-008-02: a second bootstrap is refused');
select throws_ok($$select public.bootstrap_platform_admin('f1000000-0000-0000-0000-0000000000ff')$$,
  'P0001', 'unknown_user', 'unknown users are refused');
select ok(not has_function_privilege('authenticated', 'public.bootstrap_platform_admin(uuid)', 'execute'),
  'bootstrap is not callable by signed-in users');

-- Access levels ----------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select ok(public.my_platform_access(), 'my_platform_access reports the grant even at aal1 (routing to set-up)');
select is((select count(*)::int from public.platform_tenant_directory()), 0, 'AC-008-08: no directory data at aal1 (factor enrolled, second step not passed)');
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'growth', 'trial', null, now())$$,
  'P0001', 'forbidden', 'AC-008-08: no tenant changes at aal1');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000002', 'aal2');
select ok(not public.my_platform_access(), 'a business admin has no platform grant');
select is((select count(*)::int from public.platform_tenant_directory()), 0, 'AC-008-07: business admin sees no directory');
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'enterprise', 'active', null, now())$$,
  'P0001', 'forbidden', 'AC-008-07: business admin cannot change tenants');

-- Directory (AC-008-04) ------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');
select is((select row(branch_count, member_count, owners)::text from public.platform_tenant_directory() where tenant_id = 'f2000000-0000-0000-0000-00000000000a'),
  row(1, 1, '[{"name": "Ayesha Khan", "email": "owner.p@test.local"}]'::jsonb)::text, 'AC-008-04: directory shows branches, team and owner contact');
select ok((select count(*) from public.platform_tenant_directory()) >= 4, 'directory lists every business (seed + fixture)');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000002', 'aal2');
select is((select count(*)::int from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'), 1,
  'control: the owner sees the business before it is suspended');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');

-- Status changes (AC-008-05/06) ----------------------------------------------------------------------
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'starter', 'suspended', 'no', (select updated_at from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'))$$,
  'P0001', 'reason_required', 'D8-3: suspending needs a reason of at least 5 characters');
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'starter', 'suspended', 'Unpaid invoice', now() - interval '1 day')$$,
  'P0001', 'tenant_version_conflict', 'FR-008-06: a stale version is refused');
select is((select status from public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'growth', 'suspended', 'Unpaid invoice',
            (select updated_at from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'))), 'suspended', 'AC-008-05: business suspended with a reason');
select is((select metadata from public.audit_events where action = 'platform.tenant.updated' and tenant_id = 'f2000000-0000-0000-0000-00000000000a' order by id desc limit 1),
  '{"plan": "growth", "reason": "Unpaid invoice", "status": "suspended", "previous": {"plan": "starter", "status": "trial"}}'::jsonb,
  'FR-008-07: audit records before/after and the reason');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000002', 'aal2');
select is((select count(*)::int from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'), 0,
  'AC-008-05: members of a suspended business lose access immediately');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'growth', 'trial', null, (select updated_at from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'))$$,
  'P0001', 'status_transition_not_allowed', 'D8-2: suspended cannot go back to trial');
select lives_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'growth', 'closed', 'Customer left', (select updated_at from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'))$$,
  'a suspended business can be closed with a reason');
select throws_ok($$select public.platform_update_tenant('f2000000-0000-0000-0000-00000000000a', 'enterprise', 'closed', null, (select updated_at from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'))$$,
  'P0001', 'status_transition_not_allowed', 'AC-008-06: a closed business cannot be changed (not even its plan)');

-- Direct writes stay impossible ----------------------------------------------------------------------
select throws_ok($$update public.tenants set status = 'active' where id = 'f2000000-0000-0000-0000-00000000000a'$$, '42501', null,
  'tenants have no API write privilege, even for platform admins (RPC only)');

select * from finish();
rollback;
