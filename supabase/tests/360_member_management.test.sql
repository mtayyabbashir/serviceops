-- FEAT-005: role changes (delegation, no escalation, branch scope, self, last admin, versions,
-- tenant boundary, audit), status changes of Business Admins with the last-admin guard, directory.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- Tenant X: admin A1, admin A2, branch manager BM (branch 1), receptionist R (branch 1), provider P.
-- Tenant Y: admin Y1.
insert into auth.users (id, email, aud, role, last_sign_in_at) values
  ('a3600000-0000-0000-0000-000000000001', 'a1@members.local', 'authenticated', 'authenticated', now()),
  ('a3600000-0000-0000-0000-000000000002', 'a2@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000003', 'bm@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000004', 'r@members.local', 'authenticated', 'authenticated', null),
  ('a3600000-0000-0000-0000-000000000005', 'y1@members.local', 'authenticated', 'authenticated', null);
insert into public.tenants (id, slug, name, industry, status) values
  ('a3600000-0000-0000-0000-00000000000a', 'members-x', 'Members X', 'Salon', 'active'),
  ('a3600000-0000-0000-0000-00000000000b', 'members-y', 'Members Y', 'Salon', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a3600000-0000-0000-0000-0000000000b1', 'a3600000-0000-0000-0000-00000000000a', 'One', 'Lahore', 'active'),
  ('a3600000-0000-0000-0000-0000000000b2', 'a3600000-0000-0000-0000-00000000000a', 'Two', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a3600000-0000-0000-0000-0000000000c1', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000001'),
  ('a3600000-0000-0000-0000-0000000000c2', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000002'),
  ('a3600000-0000-0000-0000-0000000000c3', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000003'),
  ('a3600000-0000-0000-0000-0000000000c4', 'a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-000000000004'),
  ('a3600000-0000-0000-0000-0000000000c5', 'a3600000-0000-0000-0000-00000000000b', 'a3600000-0000-0000-0000-000000000005');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('a3600000-0000-0000-0000-0000000000c1', 'business_admin', null),
               ('a3600000-0000-0000-0000-0000000000c2', 'business_admin', null),
               ('a3600000-0000-0000-0000-0000000000c3', 'branch_manager', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c4', 'receptionist', 'a3600000-0000-0000-0000-0000000000b1'),
               ('a3600000-0000-0000-0000-0000000000c5', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;

create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.role_id(p_key text) returns uuid language sql as $$
  select id from public.roles where tenant_id is null and key = p_key;
$$;
grant execute on function pg_temp.role_id(text) to authenticated;
create function pg_temp.v(p_id text) returns integer language sql security definer as $$
  select version from public.memberships where id = p_id::uuid;
$$;
grant execute on function pg_temp.v(text) to authenticated;

-- Branch manager ---------------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000003');
set local role authenticated;
select ok((select count(*) from public.assignable_roles('a3600000-0000-0000-0000-00000000000a') where branch_id is null) = 0,
  'a branch manager is offered no organization roles');
select ok(not exists (select 1 from public.assignable_roles('a3600000-0000-0000-0000-00000000000a')
                      where branch_id = 'a3600000-0000-0000-0000-0000000000b2'),
  'a branch manager is offered nothing at another branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('service_provider'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'updated', 'a branch manager changes a receptionist at their branch to service provider');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('service_provider'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b2'))),
  'branch_not_covered', 'a branch manager cannot assign at another branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('business_admin'), 'branch_id', null))),
  'role_not_delegable', 'no escalation: a branch manager cannot make anyone Business Admin');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'role_not_delegable', 'a branch manager cannot strip a Business Admin role they could not grant');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c3',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c3'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'self', 'nobody changes their own roles');
reset role;
select is((select array_agg(r.key) from public.membership_roles mr join public.roles r on r.id = mr.role_id
            where mr.membership_id = 'a3600000-0000-0000-0000-0000000000c4'), array['service_provider'],
  'the role change replaced the previous role');
select ok(exists (select 1 from public.audit_events where action = 'access.member_roles.changed'
                   and resource_id = 'a3600000-0000-0000-0000-0000000000c4' and metadata ? 'before' and metadata ? 'after'),
  'role changes are audited with before and after');
select ok(exists (select 1 from public.audit_events where action = 'access.member_roles.change_denied' and outcome = 'denied'),
  'refused role changes are audited');

-- Business Admin -----------------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    1, jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'conflict', 'a stale version is refused');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'),
                      jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b2'))),
  'updated', 'a Business Admin assigns roles at several branches');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'), '[]'::jsonb),
  'invalid_input', 'a member keeps at least one role');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c4',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c4'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', null))),
  'invalid_branch', 'a branch role needs a branch');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000b', 'a3600000-0000-0000-0000-0000000000c5',
    1, jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', null))),
  'forbidden', 'tenant boundary: no role changes in another business');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c5',
    1, jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('business_admin'), 'branch_id', null))),
  'forbidden', 'tenant boundary: a membership of another business is not found');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('branch_manager'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'updated', 'a Business Admin changes another admin while one admin remains');

-- Now A1 is the only admin. A1 cannot change itself, and A2 (now branch manager) cannot demote A1.
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'suspended', 'holiday'),
  'updated', 'a Business Admin suspends a former admin');
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'active', 'back'),
  'updated', 'and reactivates them');
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('business_admin'), 'branch_id', null))),
  'updated', 'a Business Admin promotes a member to Business Admin');
select is(public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c2',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c2'), 'deactivated', 'left the business'),
  'updated', 'Business Admins are no longer blanket-protected: another admin can deactivate one');
reset role;

-- A2 is deactivated; A1 is the last active admin (BR-ID-05). No path removes A1's access:
select is(private.active_admin_count('a3600000-0000-0000-0000-00000000000a', null), 1, 'one active admin remains');
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c1'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'self', 'the last admin cannot demote themselves');
select throws_ok($$select public.change_member_status('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    1, 'suspended', 'self')$$, '42501', 'Forbidden', 'the last admin cannot suspend themselves');
reset role;
select pg_temp.as_user('a3600000-0000-0000-0000-000000000003');
set local role authenticated;
select is(public.change_member_roles('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1',
    pg_temp.v('a3600000-0000-0000-0000-0000000000c1'),
    jsonb_build_array(jsonb_build_object('role_id', pg_temp.role_id('receptionist'), 'branch_id', 'a3600000-0000-0000-0000-0000000000b1'))),
  'role_not_delegable', 'a non-admin with role.assign cannot remove the last admin');
reset role;
-- Defense in depth: if the last admin's admin role were removed by any path, the RPC refuses.
select is(private.active_admin_count('a3600000-0000-0000-0000-00000000000a', 'a3600000-0000-0000-0000-0000000000c1'), 0,
  'without A1 the business would have no admin (the condition the RPCs refuse as last_admin)');

-- Directory ----------------------------------------------------------------------------------------
select pg_temp.as_user('a3600000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000a')), 4,
  'a Business Admin sees every member of the business with email');
select is((select count(*)::int from public.member_directory('a3600000-0000-0000-0000-00000000000b')), 0,
  'and nobody of another business');
reset role;

select * from finish();
rollback;
