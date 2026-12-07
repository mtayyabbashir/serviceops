-- FEAT-005: role changes (delegation on additions and removals, kept out-of-scope assignments, inactive
-- assignments, branch scope, self, last admin, versions, tenant boundary, audit), status changes of
-- Business Admins with the last-admin guard, and the scoped member directory.
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

-- Tenant X: admins A1, A2; branch manager BM (One); receptionist R (One); provider S (One and Two);
-- Z (receptionist at One and at Three, which gets suspended); OM (custom org role: user.view,
-- user.manage, role.assign, not a Business Admin). Tenant Y: admin Y1, a custom role and a branch.
insert into auth.users (id, email, aud, role, last_sign_in_at) values
  ('a3600000-0000-0000-0000-000000000001', 'a1@members.local', 'authenticated', 'authenticated', now()),
  ('a3600000-0000-0000-0000-000000000002', 'a2@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000003', 'bm@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000004', 'r@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000005', 'y1@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000006', 's@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000007', 'z@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000008', 'om@members.local', 'authenticated', 'authenticated', null);
insert into public.tenants (id, slug, name, industry, status) values
  ('a3600000-0000-0000-0000-00000000000a', 'members-x', 'Members X', 'Salon', 'active'),
  ('a3600000-0000-0000-0000-00000000000b', 'members-y', 'Members Y', 'Salon', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a3600000-0000-0000-0000-0000000000b1', 'a3600000-0000-0000-0000-00000000000a', 'One', 'Lahore', 'active'),
  ('a3600000-0000-0000-0000-0000000000b2', 'a3600000-0000-0000-0000-00000000000a', 'Two', 'Lahore', 'active'),
  ('a3600000-0000-0000-0000-0000000000b3', 'a3600000-0000-0000-0000-00000000000a', 'Three', 'Lahore', 'active'),
  ('a3600000-0000-0000-0000-0000000000b9', 'a3600000-0000-0000-0000-00000000000b', 'Y One', 'Lahore', 'active');
insert into public.roles (id, tenant_id, name, scope) values
  ('a3600000-0000-0000-0000-0000000000e1', 'a3600000-0000-0000-0000-00000000000a', 'Ops', 'organization'),
  ('a3600000-0000-0000-0000-0000000000e9', 'a3600000-0000-0000-0000-00000000000b', 'Y Custom', 'branch');
insert into public.role_permissions (role_id, permission_code) values
  ('a3600000-0000-0000-0000-0000000000e1', 'user.view'),
  ('a3600000-0000-0000-0000-0000000000e1', 'user.manage'),
  ('a3600000-0000-0000-0000-0000000000e1', 'role.assign'),
  ('a3600000-0000-0000-0000-0000000000e9', 'user.view');
insert into public.memberships (id, tenant_id, user_id) values
  ('a3600000-0000-0000-0000-0000000000c1', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000001'),
  ('a3600000-0000-0000-0000-0000000000c2', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000002'),
  ('a3600000-0000-0000-0000-0000000000c3', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000003'),
  ('a3600000-0000-0000-0000-0000000000c4', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000004'),
  ('a3600000-0000-0000-0000-0000000000c5', 'a3600000-0000-0000-0000-00000000000b', 'a3600000-0000-0000-0000-000000000005'),
  ('a3600000-0000-0000-0000-0000000000c6', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000006'),
  ('a3600000-0000-0000-0000-0000000000c7', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000007'),
  ('a3600000-0000-0000-0000-0000000000c8', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000008');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, coalesce(r.id, x.role_key::uuid), x.branch_id::uuid
  from (values ('a3600000-0000-0000-0000-0000000000c1', 'business_admin', null),
               ('a3600000-0000-0000-0000-0000000000c2', 'business_admin', null),
               ('a3600000-0000-0000-0000-0000000000c3', 'branch_manager', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c4', 'receptionist', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c5', 'business_admin', null),
               ('a3600000-0000-0000-0000-0000000000c6', 'service_provider', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c6', 'service_provider', 'a3600000-0000-0000-0000-0000000000b2'),
               ('a3600000-0000-0000-0000-0000000000c7', 'receptionist', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c7', 'receptionist', 'a3600000-0000-0000-0000-0000000000b3'),
               ('a3600000-0000-0000-0000-0000000000c8', 'a3600000-0000-0000-0000-0000000000e1', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  left join public.roles r on r.tenant_id is null and r.key = x.role_key;
update public.branches set status = 'suspended' where id = 'a3600000-0000-0000-0000-0000000000b3';

create function pg_temp.as_user(p_sub text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.role_id(p_key text) returns uuid language sql as $$
  select id from public.roles where tenant_id is null and key = p_key;
$$;
grant execute on function pg_temp.role_id(text) to authenticated;
create function pg_temp.v(p_id text) returns integer language sql security definer as $$
  select version from public.memberships where id = p_id::uuid;
$$;
grant execute on function pg_temp.v(text) to authenticated;
create function pg_temp.a(p_key text, p_branch text) returns jsonb language sql as $$
  select jsonb_build_object('role_id', pg_temp.role_id(p_key), 'branch_id', p_branch);
$$;
grant execute on function pg_temp.a(text, text) to authenticated;
create function pg_temp.roles_of(p_id text) returns text[] language sql security definer as $$
  select array_agg(r.key || '@' || coalesce(b.name, '-') order by r.key, b.name)
    from public.membership_roles mr join public.roles r on r.id = mr.role_id
    left join public.branches b on b.id = mr.branch_id
   where mr.membership_id = p_id::uuid;
$$;
grant execute on function pg_temp.roles_of(text) to authenticated;

-- Branch manager (One) ---------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000003');
set local role authenticated;
select ok((select count(*) from public.assignable_roles('a3600000-0000-0000-0000-00000000000a') where branch_id is null) = 0,
  'a branch manager is offered no organization roles');
select ok(not exists (select 1 from public.assignable_roles('a3600000-0000-0000-0000-00000000000a')
                      where branch_id <> 'a3600000-0000-0000-0000-0000000000b1'),
  'a branch manager is offered nothing at another branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(pg_temp.a('service_provider', 'a3600000-0000-0000-0000-0000000000b1'))),
  'updated', 'a branch manager changes a receptionist at their branch to service provider');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(pg_temp.a('service_provider', 'a3600000-0000-0000-0000-0000000000b2'))),
  'branch_not_covered', 'a branch manager cannot assign at another branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(pg_temp.a('business_admin', null))),
  'role_not_delegable', 'no escalation: a branch manager cannot make anyone Business Admin');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'forbidden', 'a branch manager cannot touch a member they cannot see (an organization-only admin)');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c3',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c3'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'self', 'nobody changes their own roles');
-- S holds roles at One and Two: the manager edits One only; Two is kept without being sent (review M1).
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c6',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c6'),
    jsonb_build_array(pg_temp.a('service_provider', 'a3600000-0000-0000-0000-0000000000b1'),
                      pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'updated', 'a branch manager edits a member who also holds roles elsewhere');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c6',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c6'),
    jsonb_build_array(pg_temp.a('service_provider', 'a3600000-0000-0000-0000-0000000000b1'),
                      pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'unchanged', 'sending the same choices changes nothing');
-- Z holds One and suspended Three: the manager removes One; Three cannot be removed by them and is kept.
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c7',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c7'), '[]'::jsonb),
  'updated', 'a branch manager removes the role at their branch');
-- Directory scoped like membership_roles RLS (review M3).
select is((select jsonb_array_length(d.roles) || '/' || d.hidden_roles from public.member_directory('a3600000-0000-0000-0000-00000000000a') d
            where d.membership_id = 'a3600000-0000-0000-0000-0000000000c6'), '2/1',
  'a branch manager sees only the roles at their branch and a count of the others');
select ok(not exists (select 1 from public.member_directory('a3600000-0000-0000-0000-00000000000a') where can_manage_status),
  'a branch manager is offered no status changes');
reset role;
select is(pg_temp.roles_of('a3600000-0000-0000-0000-0000000000c4'), array['service_provider@One'],
  'the role change replaced the previous role');
select is(pg_temp.roles_of('a3600000-0000-0000-0000-0000000000c6'),
  array['receptionist@One', 'service_provider@One', 'service_provider@Two'], 'the role at another branch was kept');
select is(pg_temp.roles_of('a3600000-0000-0000-0000-0000000000c7'), array['receptionist@Three'],
  'an assignment the manager cannot remove was kept');
select is((select mr.assigned_by from public.membership_roles mr join public.roles r on r.id = mr.role_id
            where mr.membership_id = 'a3600000-0000-0000-0000-0000000000c6' and r.key = 'receptionist'),
  'a3600000-0000-0000-0000-000000000003'::uuid, 'added assignments record who assigned them');
select ok(exists (select 1 from public.audit_events where action = 'access.member_roles.changed'
                   and resource_id = 'a3600000-0000-0000-0000-0000000000c4' and metadata ? 'before' and metadata ? 'after'),
  'role changes are audited with before and after');
select ok(exists (select 1 from public.audit_events where action = 'access.member_roles.change_denied' and outcome = 'denied'),
  'refused role changes are audited');

-- Business Admin -----------------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    1, jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'conflict', 'a stale version is refused');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'),
                      pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b2'))),
  'updated', 'a Business Admin assigns roles at several branches');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'), '[]'::jsonb),
  'no_roles', 'a member keeps at least one role');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'), jsonb_build_array(pg_temp.a('receptionist', null))),
  'invalid_branch', 'a branch role needs a branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000b', 'a3600000-0000-0000-0000-0000000000c5',
    1, jsonb_build_array(pg_temp.a('receptionist', null))),
  'forbidden', 'tenant boundary: no role changes in another business');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c5',
    1, jsonb_build_array(pg_temp.a('business_admin', null))),
  'forbidden', 'tenant boundary: a membership of another business is not found');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', 'a3600000-0000-0000-0000-0000000000e9', 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'invalid_role', 'tenant boundary: another business''s custom role is refused');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b9'))),
  'invalid_branch', 'tenant boundary: another business''s branch is refused');
-- Inactive assignment (suspended branch): a Business Admin can remove it (review M2).
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c7',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c7'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b2'))),
  'updated', 'a Business Admin replaces a role at a suspended branch');
select is((select jsonb_array_length(d.roles) || '/' || d.hidden_roles from public.member_directory('a3600000-0000-0000-0000-00000000000a') d
            where d.membership_id = 'a3600000-0000-0000-0000-0000000000c6'), '3/0',
  'a Business Admin sees every role of a member');
select ok((select can_manage_status from public.member_directory('a3600000-0000-0000-0000-00000000000a')
            where membership_id = 'a3600000-0000-0000-0000-0000000000c4'),
  'a Business Admin is offered status changes for a receptionist');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'),
    jsonb_build_array(pg_temp.a('branch_manager', 'a3600000-0000-0000-0000-0000000000b1'))),
  'updated', 'a Business Admin changes another admin while one admin remains');
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'suspended', 'holiday'),
  'updated', 'a Business Admin suspends a former admin');
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'active', 'back'),
  'updated', 'and reactivates them');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), jsonb_build_array(pg_temp.a('business_admin', null))),
  'updated', 'a Business Admin promotes a member to Business Admin');
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'deactivated', 'left the business'),
  'updated', 'Business Admins are no longer blanket-protected: another admin can deactivate one');
reset role;
select is(pg_temp.roles_of('a3600000-0000-0000-0000-0000000000c7'), array['receptionist@Two'],
  'the inactive assignment was removed');

-- A non-admin with user.manage and role.assign (OM) cannot manage or strip a Business Admin ------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000008');
set local role authenticated;
select throws_ok($$select public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c1'), 'suspended', 'attempt')$$, '42501', 'Forbidden',
  'only a Business Admin changes a Business Admin''s status');
select is((select can_manage_status from public.member_directory('a3600000-0000-0000-0000-00000000000a')
            where membership_id = 'a3600000-0000-0000-0000-0000000000c1'), false,
  'and the directory does not offer it');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c1'), '[]'::jsonb),
  'unchanged', 'a role the caller cannot remove (Business Admin) is kept whatever is sent');
reset role;
select is(pg_temp.roles_of('a3600000-0000-0000-0000-0000000000c1'), array['business_admin@-'],
  'the last admin keeps the Business Admin role');

-- Last admin (BR-ID-05): A2 is deactivated; A1 is the last active admin --------------------------------
select is(private.active_admin_count('a3600000-0000-0000-0000-00000000000a', null), 1, 'one active admin remains');
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c1'),
    jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'self', 'the last admin cannot demote themselves');
select throws_ok($$select public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    1, 'suspended', 'self')$$, '42501', 'Forbidden', 'the last admin cannot suspend themselves');
reset role;
-- Only a Business Admin may remove the role and nobody targets themselves, so no RPC path reaches it;
-- change_member_roles still checks it before writing (defence in depth).
select is(private.active_admin_count('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1'), 0,
  'without A1 the business would have no admin (the condition refused as last_admin)');

-- Deny paths ----------------------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'), jsonb_build_array(pg_temp.a('receptionist', 'a3600000-0000-0000-0000-0000000000b1'))),
  'forbidden', 'role changes need two-step verification (aal2)');
reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('a3600000-0000-0000-0000-0000000000f1', 'a3600000-0000-0000-0000-000000000001', 'Test authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
set local role authenticated;
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000a')), 0,
  'the directory is empty for an aal1 session of a user with an authenticator');
reset role;
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000a')), 7,
  'a Business Admin sees every member of the business');
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000b')), 0,
  'and nobody of another business');
reset role;
select pg_temp.as_user('a3600000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000a')), 0,
  'a non-member sees no directory');
select is((select count(*)::int from public.assignable_roles('a3600000-0000-0000-0000-00000000000a')), 0,
  'a non-member is offered no roles');
reset role;
select pg_temp.as_user('a3600000-0000-0000-0000-000000000004');
set local role authenticated;
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000a')), 0,
  'a member without user.view sees no directory');
reset role;

select * from finish();
rollback;
