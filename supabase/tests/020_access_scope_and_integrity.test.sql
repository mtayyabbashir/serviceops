-- FEAT-002 Stage 8 hardening tests: role immutability, branch-scoped visibility, suspended branches,
-- column-level branch writes, service_role limits, audit timestamps, exact system role grants.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- Fixtures --------------------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a1000000-0000-0000-0000-000000000001', 'org.admin@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000002', 'bm.one@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000003', 'recep.one@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000004', 'recep.two@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000005', 'cashier.closed@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000006', 'dual.admin@test.local', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000007', 'nobody@test.local', 'authenticated', 'authenticated');

insert into public.tenants (id, slug, name, industry, status) values
  ('a2000000-0000-0000-0000-00000000000a', 'scope-a', 'Scope Tenant A', 'Dental Clinic', 'active'),
  ('a2000000-0000-0000-0000-00000000000b', 'scope-b', 'Scope Tenant B', 'Salon & Spa', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a3000000-0000-0000-0000-0000000000a1', 'a2000000-0000-0000-0000-00000000000a', 'SA One', 'Lahore', 'active'),
  ('a3000000-0000-0000-0000-0000000000a2', 'a2000000-0000-0000-0000-00000000000a', 'SA Two', 'Lahore', 'active'),
  ('a3000000-0000-0000-0000-0000000000a3', 'a2000000-0000-0000-0000-00000000000a', 'SA Closed', 'Lahore', 'suspended'),
  ('a3000000-0000-0000-0000-0000000000b1', 'a2000000-0000-0000-0000-00000000000b', 'SB One', 'Lahore', 'active');

insert into public.memberships (id, tenant_id, user_id) values
  ('a4000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001'),
  ('a4000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000002'),
  ('a4000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000003'),
  ('a4000000-0000-0000-0000-000000000004', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000004'),
  ('a4000000-0000-0000-0000-000000000005', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000005'),
  ('a4000000-0000-0000-0000-000000000006', 'a2000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000006'),
  ('a4000000-0000-0000-0000-000000000007', 'a2000000-0000-0000-0000-00000000000b', 'a1000000-0000-0000-0000-000000000006');

insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values
    ('a4000000-0000-0000-0000-000000000001', 'business_admin', null),
    ('a4000000-0000-0000-0000-000000000002', 'branch_manager', 'a3000000-0000-0000-0000-0000000000a1'),
    ('a4000000-0000-0000-0000-000000000003', 'receptionist', 'a3000000-0000-0000-0000-0000000000a1'),
    ('a4000000-0000-0000-0000-000000000004', 'receptionist', 'a3000000-0000-0000-0000-0000000000a2'),
    ('a4000000-0000-0000-0000-000000000005', 'cashier', 'a3000000-0000-0000-0000-0000000000a3'),
    ('a4000000-0000-0000-0000-000000000006', 'business_admin', null),
    ('a4000000-0000-0000-0000-000000000007', 'business_admin', null)
  ) as x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;

insert into public.roles (id, tenant_id, name, scope, view_mode) values
  ('a5000000-0000-0000-0000-0000000000a1', 'a2000000-0000-0000-0000-00000000000a', 'Assigned Custom', 'branch', 'full'),
  ('a5000000-0000-0000-0000-0000000000a2', 'a2000000-0000-0000-0000-00000000000a', 'Unassigned Custom', 'branch', 'full'),
  ('a5000000-0000-0000-0000-0000000000a3', 'a2000000-0000-0000-0000-00000000000a', 'Mobile Custom', 'branch', 'mobile'),
  ('a5000000-0000-0000-0000-0000000000a4', 'a2000000-0000-0000-0000-00000000000a', 'Powerful Custom', 'organization', 'full'),
  ('a5000000-0000-0000-0000-0000000000b1', 'a2000000-0000-0000-0000-00000000000b', 'Tenant B Custom', 'organization', 'full');
insert into public.role_permissions (role_id, permission_code) values
  ('a5000000-0000-0000-0000-0000000000a1', 'payment.record'),
  ('a5000000-0000-0000-0000-0000000000a4', 'user.manage'),
  ('a5000000-0000-0000-0000-0000000000b1', 'customer.view');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id) values
  ('a2000000-0000-0000-0000-00000000000a', 'a4000000-0000-0000-0000-000000000003', 'a5000000-0000-0000-0000-0000000000a1', 'a3000000-0000-0000-0000-0000000000a1');

-- M1: role immutability and BR-RL-02 ------------------------------------------------------------
select throws_ok($$update public.roles set tenant_id = 'a2000000-0000-0000-0000-00000000000b' where id = 'a5000000-0000-0000-0000-0000000000a1'$$,
  '42501', null, 'M1: a role cannot move to another tenant');
select throws_ok($$update public.roles set scope = 'organization' where id = 'a5000000-0000-0000-0000-0000000000a1'$$,
  '23514', null, 'M1: an assigned branch role cannot be widened to organization scope');
select lives_ok($$update public.roles set scope = 'organization' where id = 'a5000000-0000-0000-0000-0000000000a2'$$,
  'M1: an unassigned role may change scope');
select throws_ok($$insert into public.role_permissions (role_id, permission_code) values ('a5000000-0000-0000-0000-0000000000a3', 'payment.refund')$$,
  '23514', null, 'BR-RL-02: a mobile-mode role cannot receive a high-privilege permission');
select throws_ok($$update public.roles set view_mode = 'mobile' where id = 'a5000000-0000-0000-0000-0000000000a4'$$,
  '23514', null, 'BR-RL-02: a role holding high-privilege permissions cannot switch to mobile mode');

-- AC-002-14: exact system role grants (PERMISSIONS.md §2) ---------------------------------------
create temporary view role_codes as
  select r.key, array_agg(rp.permission_code order by rp.permission_code) as codes
    from public.roles r join public.role_permissions rp on rp.role_id = r.id
   where r.tenant_id is null group by r.key;
create function pg_temp.sorted(text[]) returns text[] language sql as $$ select array_agg(x order by x) from unnest($1) x $$;

select is((select codes from role_codes where key = 'branch_manager'), pg_temp.sorted(array[
  'appointment.view','appointment.view_own','appointment.create','appointment.update','appointment.cancel','appointment.status.update','availability.view',
  'calendar.view','frontdesk.view','customer.search_minimal','customer.view','customer.create','customer.update','customer.export',
  'payment.record','payment.refund','finance.view','staff.view','staff.manage','roster.manage','leave.request','leave.approve',
  'service.manage','resource.manage','lead.manage','inventory.manage','package.manage','package.sell','analytics.view',
  'branch.view','user.view','user.invite','user.manage','user.suspend','role.view','role.assign','task.manage','task.view_own']),
  'Branch Manager grants match the approved matrix (no messaging.manage)');
select is((select codes from role_codes where key = 'receptionist'), pg_temp.sorted(array[
  'appointment.view','appointment.create','appointment.update','appointment.cancel','appointment.status.update','availability.view',
  'calendar.view','frontdesk.view','customer.search_minimal','customer.view','customer.create','customer.update','payment.record',
  'leave.request','lead.manage','package.sell','task.view_own']), 'Receptionist grants match the approved matrix');
select is((select codes from role_codes where key = 'service_provider'), pg_temp.sorted(array[
  'appointment.view_own','appointment.create','availability.view','calendar.view','customer.search_minimal','leave.request','task.view_own']),
  'Service Provider grants match the approved matrix');
select is((select codes from role_codes where key = 'cashier'), pg_temp.sorted(array[
  'appointment.view','frontdesk.view','customer.search_minimal','customer.view','payment.record','payment.refund','finance.view',
  'package.sell','inventory.manage','leave.request','task.view_own']), 'Cashier grants match the approved matrix');
select is((select codes from role_codes where key = 'mobile_booking_agent'), pg_temp.sorted(array[
  'appointment.create','availability.view','customer.search_minimal','customer.create','leave.request']),
  'Mobile Booking Agent grants match the approved matrix');

-- m2/m3/m6: owner and service_role limits ---------------------------------------------------------
select throws_ok($$truncate public.roles cascade$$, '42501', null, 'm2: the role catalogue cannot be truncated, even by the owner');
insert into public.audit_events (occurred_at, actor_type, action) values (now() - interval '3 years', 'system', 'test.backdated');
select ok((select occurred_at > now() - interval '1 minute' from public.audit_events where action = 'test.backdated'),
  'm3: audit rows are stamped by the database (backdating is ignored)');
set local role service_role;
select throws_ok($$truncate public.role_permissions$$, '42501', null, 'm2: service_role cannot truncate role grants');
select throws_ok($$insert into public.audit_events (actor_type, action) values ('system', 'test.direct')$$, '42501', null, 'm3: service_role cannot insert audit rows directly');
select lives_ok($$select private.log_audit_event('test.via_writer', 'a2000000-0000-0000-0000-00000000000a')$$, 'm3: service_role writes audit rows through the writer');
select lives_ok($$select private.rate_limit_hit('t:svc', 5, 60), private.purge_rate_limits()$$, 'm6: service_role can run the rate limiter and its housekeeping');
reset role;

-- M2: branch-scoped team visibility (Branch Manager of branch SA One) ----------------------------
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is((select array_agg(user_id::text order by user_id) from public.memberships),
  array['a1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000003'],
  'M2: a branch manager sees only members assigned to their branch (and themselves)');
select is((select array_agg(id::text order by id) from public.profiles),
  array['a1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000003'],
  'M2: a branch manager sees only the profiles of their branch''s members');
select is((select count(*)::int from public.membership_roles where branch_id is distinct from 'a3000000-0000-0000-0000-0000000000a1'), 0,
  'M2: a branch manager sees no role assignments outside their branch');
select ok(private.has_permission('a2000000-0000-0000-0000-00000000000a', 'customer.export'), 'approved: branch managers may export customers');
select ok(not private.has_permission('a2000000-0000-0000-0000-00000000000a', 'messaging.manage'), 'branch managers no longer hold messaging.manage');

-- Organization admin sees the whole tenant ------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.memberships), 6, 'an organization-scoped admin sees every member of the tenant');

-- m5: grants on a suspended branch confer nothing ------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000005","role":"authenticated","aal":"aal1"}', true);
select ok(not private.has_permission('a2000000-0000-0000-0000-00000000000a', 'payment.record'), 'm5: a role on a suspended branch grants no tenant permission');
select ok(not private.has_branch_permission('a2000000-0000-0000-0000-00000000000a', 'a3000000-0000-0000-0000-0000000000a3', 'payment.record'),
  'm5: a role on a suspended branch grants no branch permission');

-- m1: branches cannot be moved between tenants ---------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000006","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$update public.branches set tenant_id = 'a2000000-0000-0000-0000-00000000000b' where id = 'a3000000-0000-0000-0000-0000000000a2'$$,
  '42501', null, 'm1: a branch cannot be moved to another tenant, even by an admin of both');
select throws_ok($$update public.branches set name = 'SA Two Renamed' where id = 'a3000000-0000-0000-0000-0000000000a2'$$,
  '42501', null, 'm1 (FEAT-010): business fields change only through save_branch (tested in 080), never directly');

-- m7: role_permissions RLS ----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000007","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.role_permissions where role_id = 'a5000000-0000-0000-0000-0000000000b1'), 0,
  'm7: an outsider cannot see another tenant''s custom role grants');
select ok((select count(*) from public.role_permissions) > 0, 'm7: system role grants remain visible to any signed-in user');

reset role;
select * from finish();
rollback;
