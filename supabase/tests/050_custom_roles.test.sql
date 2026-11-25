-- FEAT-004: custom role RPCs (save_custom_role, set_custom_role_status, role_assignment_counts).
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

-- Fixtures: business X (admin, branch manager, receptionist, delegator), business Y (admin) ------------
insert into auth.users (id, email, aud, role) values
  ('d1000000-0000-0000-0000-000000000001', 'admin.x@test.local', 'authenticated', 'authenticated'),
  ('d1000000-0000-0000-0000-000000000002', 'manager.x@test.local', 'authenticated', 'authenticated'),
  ('d1000000-0000-0000-0000-000000000003', 'recep.x@test.local', 'authenticated', 'authenticated'),
  ('d1000000-0000-0000-0000-000000000004', 'delegator.x@test.local', 'authenticated', 'authenticated'),
  ('d1000000-0000-0000-0000-000000000005', 'admin.y@test.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('d2000000-0000-0000-0000-00000000000a', 'roles-x', 'Roles X', 'Dental Clinic', 'active'),
  ('d2000000-0000-0000-0000-00000000000b', 'roles-y', 'Roles Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('d3000000-0000-0000-0000-0000000000a1', 'd2000000-0000-0000-0000-00000000000a', 'X One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('d4000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-00000000000a', 'd1000000-0000-0000-0000-000000000001'),
  ('d4000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-00000000000a', 'd1000000-0000-0000-0000-000000000002'),
  ('d4000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-00000000000a', 'd1000000-0000-0000-0000-000000000003'),
  ('d4000000-0000-0000-0000-000000000004', 'd2000000-0000-0000-0000-00000000000a', 'd1000000-0000-0000-0000-000000000004'),
  ('d4000000-0000-0000-0000-000000000005', 'd2000000-0000-0000-0000-00000000000b', 'd1000000-0000-0000-0000-000000000005');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('d4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('d4000000-0000-0000-0000-000000000002', 'branch_manager', 'd3000000-0000-0000-0000-0000000000a1'),
               ('d4000000-0000-0000-0000-000000000003', 'receptionist', 'd3000000-0000-0000-0000-0000000000a1'),
               ('d4000000-0000-0000-0000-000000000005', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

-- Business Admin creates a role (AC-004-01) -------------------------------------------------------
select pg_temp.as_user('d1000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'senior', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null,
  '  Senior Receptionist ', 'Front desk lead', 'branch', 'full', array['appointment.view', 'appointment.create', 'payment.record', 'appointment.view'], null);
select is((select row(name, scope, view_mode, status, version)::text from public.roles where id = (select id from ids where k = 'senior')),
  '("Senior Receptionist",branch,full,active,1)', 'AC-004-01: admin creates a custom role (name trimmed)');
select is((select array_agg(permission_code order by permission_code) from public.role_permissions where role_id = (select id from ids where k = 'senior')),
  array['appointment.create', 'appointment.view', 'payment.record'], 'AC-004-01: grants saved without duplicates');
select is((select count(*)::int from public.audit_events where action = 'role.created' and resource_id = (select id::text from ids where k = 'senior')
            and actor_user_id = 'd1000000-0000-0000-0000-000000000001' and tenant_id = 'd2000000-0000-0000-0000-00000000000a'),
  1, 'AC-004-10: role.created audited with actor and tenant');

-- Validation ----------------------------------------------------------------------------------------
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'senior receptionist', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'role_name_taken', 'D4-3: names are unique ignoring case');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Receptionist', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'role_name_reserved', 'AC-004-03: built-in role names are reserved');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Mobile Refunds', null, 'branch', 'mobile', array['payment.refund'], null)$$,
  'P0001', 'mobile_high_privilege', 'AC-004-04: mobile roles cannot hold high-privilege permissions');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Nothing', null, 'branch', 'full', array[]::text[], null)$$,
  'P0001', 'permissions_required', 'a role needs at least one permission');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Made Up', null, 'branch', 'full', array['root.everything'], null)$$,
  'P0001', 'unknown_permission', 'unknown permission codes are refused');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'xy', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'invalid_name', 'names shorter than 3 characters are refused');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Bad Scope', null, 'global', 'full', array['appointment.view'], null)$$,
  'P0001', 'invalid_input', 'unknown scope is refused');

-- Direct writes stay impossible ------------------------------------------------------------------------
select throws_ok($$insert into public.roles (tenant_id, name) values ('d2000000-0000-0000-0000-00000000000a', 'Direct')$$, '42501', null,
  'the roles table has no API write privilege (the RPC is the only path)');
select throws_ok($$insert into public.role_permissions (role_id, permission_code) select id, 'role.manage' from ids where k = 'senior'$$, '42501', null,
  'role_permissions has no API write privilege');

-- Update with optimistic versioning (AC-004-06) ----------------------------------------------------
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'senior'), 'Senior Receptionist', null, 'branch', 'full', array['appointment.view'], 7)$$,
  'P0001', 'role_version_conflict', 'AC-004-06: a stale version is refused');
select is((select version from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'senior'),
  'Senior Receptionist', 'Leads the desk', 'branch', 'mobile', array['appointment.view', 'appointment.create'], 1)), 2,
  'update with the current version succeeds and bumps the version (full -> mobile, refund-free)');
select is((select array_agg(permission_code order by permission_code) from public.role_permissions where role_id = (select id from ids where k = 'senior')),
  array['appointment.create', 'appointment.view'], 'removed grants are deleted');
select is((select metadata -> 'previous' -> 'permissions' from public.audit_events where action = 'role.updated' and resource_id = (select id::text from ids where k = 'senior')),
  '["appointment.create", "appointment.view", "payment.record"]'::jsonb, 'AC-004-10: role.updated records the previous permission set');

-- System roles stay read-only through the RPCs ---------------------------------------------------------
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from public.roles where key = 'receptionist' and tenant_id is null), 'Receptionist Plus', null, 'branch', 'full', array['appointment.view'], 1)$$,
  'P0001', 'forbidden', 'FR-004-06: system roles cannot be edited');
select throws_ok($$select public.set_custom_role_status((select id from public.roles where key = 'receptionist' and tenant_id is null), 'archived', 1)$$,
  'P0001', 'forbidden', 'system roles cannot be archived');

-- Assignment counts --------------------------------------------------------------------------------
reset role;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select 'd2000000-0000-0000-0000-00000000000a', 'd4000000-0000-0000-0000-000000000003', id, 'd3000000-0000-0000-0000-0000000000a1' from ids where k = 'senior';
set local role authenticated;
select is((select assigned from public.role_assignment_counts('d2000000-0000-0000-0000-00000000000a') where role_id = (select id from ids where k = 'senior')),
  1, 'role_assignment_counts reports assignments to holders of role.view');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'senior'), 'Senior Receptionist', null, 'organization', 'full', array['appointment.view'], 2)$$,
  'P0001', 'role_scope_locked', 'the scope of an assigned role cannot change');

-- Archive / restore (AC-004-05) --------------------------------------------------------------------
select throws_ok($$select public.set_custom_role_status((select id from ids where k = 'senior'), 'archived', 2)$$,
  'P0001', 'role_in_use', 'AC-004-05: an assigned role cannot be archived');
insert into ids select 'spare', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Spare Role', null, 'organization', 'full', array['analytics.view'], null);
select is((select status from public.set_custom_role_status((select id from ids where k = 'spare'), 'archived', 1)), 'archived', 'AC-004-05: an unassigned role is archived');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'spare'), 'Spare Role', null, 'organization', 'full', array['analytics.view'], 2)$$,
  'P0001', 'role_archived', 'an archived role cannot be edited');
select is((select status from public.set_custom_role_status((select id from ids where k = 'spare'), 'active', 2)), 'active', 'AC-004-05: an archived role is restored');
select is((select array_agg(action order by id) from public.audit_events where resource_id = (select id::text from ids where k = 'spare')),
  array['role.created', 'role.archived', 'role.restored'], 'AC-004-10: archive and restore are audited');

-- People without role.manage, and other businesses (AC-004-07, FR-004-08) -------------------------------
select pg_temp.as_user('d1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Sneaky', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'a receptionist cannot create roles');
select is((select count(*)::int from public.role_assignment_counts('d2000000-0000-0000-0000-00000000000a')), 0, 'role_assignment_counts is empty without role.view');
select pg_temp.as_user('d1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Manager Made', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'D4-1: a branch manager (role.view only) cannot create roles');
select pg_temp.as_user('d1000000-0000-0000-0000-000000000005');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Foreign', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'AC-004-07: another business''s admin cannot create roles here');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000b', (select id from ids where k = 'spare'), 'Stolen', null, 'organization', 'full', array['analytics.view'], 3)$$,
  'P0001', 'forbidden', 'AC-004-07: passing your own tenant id does not reach another business''s role');
select throws_ok($$select public.set_custom_role_status((select id from ids where k = 'spare'), 'archived', 3)$$,
  'P0001', 'forbidden', 'AC-004-07: another business''s admin cannot archive the role');

-- Delegation (AC-004-02, review M1/M2) ---------------------------------------------------------------
-- "Branch Delegator" gives role.manage and payment.refund for ONE branch; "Org Delegator" gives role.manage
-- business-wide but no refunds.
select pg_temp.as_user('d1000000-0000-0000-0000-000000000001');
insert into ids select 'branch_delegator', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Branch Delegator', null, 'branch', 'full',
  array['role.manage', 'role.view', 'appointment.view', 'payment.refund'], null);
insert into ids select 'org_delegator', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Org Delegator', null, 'organization', 'full',
  array['role.manage', 'role.view', 'appointment.view', 'appointment.create'], null);
insert into ids select 'refunds', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Refund Desk', null, 'branch', 'full',
  array['payment.refund', 'appointment.view'], null);
reset role;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select 'd2000000-0000-0000-0000-00000000000a', 'd4000000-0000-0000-0000-000000000004', id, 'd3000000-0000-0000-0000-0000000000a1' from ids where k = 'branch_delegator';
set local role authenticated;
select pg_temp.as_user('d1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Booker', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'M1: role.manage held for one branch does not allow managing the business''s roles');
reset role;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select 'd2000000-0000-0000-0000-00000000000a', 'd4000000-0000-0000-0000-000000000004', id, null from ids where k = 'org_delegator';
set local role authenticated;
select lives_ok($$insert into ids select 'booker', id from public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Booker', null, 'branch', 'full', array['appointment.create'], null)$$,
  'delegation: permissions the editor holds business-wide can be granted');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Refunder', null, 'organization', 'full', array['customer.export'], null)$$,
  'P0001', 'permission_not_delegable', 'AC-004-02: a permission the editor lacks cannot be granted');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'booker'), 'Booker', null, 'branch', 'full', array['appointment.create', 'payment.refund'], 1)$$,
  'P0001', 'permission_not_delegable', 'M1: a permission held only for one branch cannot be granted, even in a branch role');
select lives_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Wide Booker', null, 'organization', 'full', array['appointment.create'], null)$$,
  'delegation: business-wide permissions can go into an organization-wide role');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'refunds'), 'Harmless Name', null, 'branch', 'full', array['payment.refund', 'appointment.view'], 1)$$,
  'P0001', 'role_exceeds_your_access', 'M2: a role holding more than the editor cannot be renamed or edited');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'refunds'), 'Refund Desk', null, 'branch', 'full', array['appointment.view'], 1)$$,
  'P0001', 'role_exceeds_your_access', 'M2: permissions the editor lacks cannot be stripped from a role');
select throws_ok($$select public.set_custom_role_status((select id from ids where k = 'refunds'), 'archived', 1)$$,
  'P0001', 'role_exceeds_your_access', 'M2: a role holding more than the editor cannot be archived');

-- D-07: role.manage is high-privilege, so it needs aal2 while admin MFA is required (AC-004-08) -----
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
set local role authenticated;
select pg_temp.as_user('d1000000-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Needs MFA', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'AC-004-08: an aal1 admin session cannot change roles while admin MFA is required');
select pg_temp.as_user('d1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000a', null, 'Needs MFA', null, 'branch', 'full', array['appointment.view'], null)$$,
  'AC-004-08: an aal2 admin session can change roles');

-- Cap (D4-6) -------------------------------------------------------------------------------------------
reset role;
insert into public.roles (tenant_id, name) select 'd2000000-0000-0000-0000-00000000000b', 'Filler ' || g from generate_series(1, 50) g;
set local role authenticated;
select pg_temp.as_user('d1000000-0000-0000-0000-000000000005', 'aal2');
select throws_ok($$select public.save_custom_role('d2000000-0000-0000-0000-00000000000b', null, 'One Too Many', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'role_limit_reached', 'D4-6: at most 50 active custom roles per business');

select * from finish();
rollback;
