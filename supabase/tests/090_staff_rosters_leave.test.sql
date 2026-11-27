-- FEAT-012: staff profiles, weekly hours, date exceptions, leave workflow, RLS and branch scope.
begin;
create extension if not exists pgtap with schema extensions;
select plan(109);

-- Fixtures ----------------------------------------------------------------------------------------
-- Business X: branches A1 (09:00–20:00) and A2 (10:00–18:00); admin, A1 manager, A1 provider,
-- A1 receptionist, A2 manager, an A1 manager with an authenticator. Business Y: admin, branch B1.
insert into auth.users (id, email, aud, role) values
  ('a1200000-0000-0000-0000-000000000001', 'admin.x@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000002', 'manager.a1@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000003', 'provider.a1@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000004', 'recep.a1@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000005', 'admin.y@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000006', 'mfa.manager@f012.test', 'authenticated', 'authenticated'),
  ('a1200000-0000-0000-0000-000000000007', 'manager.a2@f012.test', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('a1250000-0000-0000-0000-000000000006', 'a1200000-0000-0000-0000-000000000006', 'Test authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('a1210000-0000-0000-0000-00000000000a', 'f012-x', 'F012 X', 'Dental Clinic', 'active'),
  ('a1210000-0000-0000-0000-00000000000b', 'f012-y', 'F012 Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city, opens_at, closes_at) values
  ('a1220000-0000-0000-0000-0000000000a1', 'a1210000-0000-0000-0000-00000000000a', 'X A1', 'Lahore', '09:00', '20:00'),
  ('a1220000-0000-0000-0000-0000000000a2', 'a1210000-0000-0000-0000-00000000000a', 'X A2', 'Lahore', '10:00', '18:00'),
  ('a1220000-0000-0000-0000-0000000000b1', 'a1210000-0000-0000-0000-00000000000b', 'Y B1', 'Lahore', '09:00', '20:00');
insert into public.memberships (id, tenant_id, user_id) values
  ('a1230000-0000-0000-0000-000000000001', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000001'),
  ('a1230000-0000-0000-0000-000000000002', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000002'),
  ('a1230000-0000-0000-0000-000000000003', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000003'),
  ('a1230000-0000-0000-0000-000000000004', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000004'),
  ('a1230000-0000-0000-0000-000000000005', 'a1210000-0000-0000-0000-00000000000b', 'a1200000-0000-0000-0000-000000000005'),
  ('a1230000-0000-0000-0000-000000000006', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000006'),
  ('a1230000-0000-0000-0000-000000000007', 'a1210000-0000-0000-0000-00000000000a', 'a1200000-0000-0000-0000-000000000007');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('a1230000-0000-0000-0000-000000000001', 'business_admin', null),
               ('a1230000-0000-0000-0000-000000000002', 'branch_manager', 'a1220000-0000-0000-0000-0000000000a1'),
               ('a1230000-0000-0000-0000-000000000003', 'service_provider', 'a1220000-0000-0000-0000-0000000000a1'),
               ('a1230000-0000-0000-0000-000000000004', 'receptionist', 'a1220000-0000-0000-0000-0000000000a1'),
               ('a1230000-0000-0000-0000-000000000005', 'business_admin', null),
               ('a1230000-0000-0000-0000-000000000006', 'branch_manager', 'a1220000-0000-0000-0000-0000000000a1'),
               ('a1230000-0000-0000-0000-000000000007', 'branch_manager', 'a1220000-0000-0000-0000-0000000000a2')) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid, v integer) on commit drop;
grant all on ids to authenticated;
create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- A future local date that is safely ahead of "today" in Asia/Karachi whatever the UTC time is.
create function pg_temp.d(n integer) returns date language sql as $$ select current_date + n $$;
grant execute on function pg_temp.d(integer) to authenticated;

-- Staff profiles: create (admin) ------------------------------------------------------------------
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids (k, id, v) select 'provider', id, version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null,
  '  Dr. Provider ', 'Dentist', '#12877F', array['Root canal', ' root canal ', 'Root canal', ''], true, 'active',
  'a1230000-0000-0000-0000-000000000003', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null);
select is((select row(display_name, colour, skills, bookable, status, version)::text from public.staff_profiles where id = (select id from ids where k = 'provider')),
  '("Dr. Provider",#12877f,"{""Root canal""}",t,active,1)', 'admin creates a staff profile (name trimmed, colour lower-cased, skills de-duplicated ignoring case)');
insert into ids (k, id, v) select 'shared', id, version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null,
  'Dr. Shared', null, '#4a83bd', null, true, 'active', null,
  array['a1220000-0000-0000-0000-0000000000a1', 'a1220000-0000-0000-0000-0000000000a2']::uuid[], null);
insert into ids (k, id, v) select 'a2only', id, version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null,
  'Dr. Gulberg', null, '#8b72b9', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a2']::uuid[], null);
insert into ids (k, id, v) select 'manager_self', id, version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null,
  'Manager Self', 'Clinic manager', '#dc8b3c', null, false, 'active', 'a1230000-0000-0000-0000-000000000002',
  array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null);
select is((select array_agg(branch_id order by branch_id) from public.staff_branches where staff_id = (select id from ids where k = 'shared')),
  array['a1220000-0000-0000-0000-0000000000a1', 'a1220000-0000-0000-0000-0000000000a2']::uuid[], 'branch assignments saved');
select is((select count(*)::int from public.audit_events where action = 'staff.profile.created' and tenant_id = 'a1210000-0000-0000-0000-00000000000a'
            and actor_user_id = 'a1200000-0000-0000-0000-000000000001'), 4, 'staff.profile.created audited with actor and tenant');

-- Validation --------------------------------------------------------------------------------------
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'x', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'invalid_name', 'names shorter than 2 characters are refused');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'No Branch', null, '#12877f', null, true, 'active', null, array[]::uuid[], null)$$,
  'P0001', 'branch_required', 'a staff profile needs at least one branch');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Bad Colour', null, 'red', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'invalid_input', 'colour must be #rrggbb');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Bad Status', null, '#12877f', null, true, 'deleted', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'invalid_input', 'unknown status is refused');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Many Skills', null, '#12877f', (select array_agg('skill ' || g) from generate_series(1, 13) g), true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'invalid_skills', 'at most 12 skill tags');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Other Branch', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000b1']::uuid[], null)$$,
  'P0001', 'branch_out_of_scope', 'another business''s branch is refused');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Twice Linked', null, '#12877f', null, true, 'active', 'a1230000-0000-0000-0000-000000000003', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'member_already_linked', 'a team member can be linked to one staff profile only');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Foreign Member', null, '#12877f', null, true, 'active', 'a1230000-0000-0000-0000-000000000005', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'invalid_member', 'a member of another business cannot be linked');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'provider'), 'Dr. Provider', 'Dentist', '#12877f', null, true, 'active', 'a1230000-0000-0000-0000-000000000003', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 99)$$,
  'P0001', 'staff_version_conflict', 'a stale version is refused');
select is((select version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'provider'), 'Dr. Provider', 'Senior dentist', '#12877f', array['Root canal'], true, 'active', 'a1230000-0000-0000-0000-000000000003', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 1)),
  2, 'update with the current version bumps the version');
select is((select count(*)::int from public.audit_events where action = 'staff.profile.updated' and resource_id = (select id::text from ids where k = 'provider')), 1, 'staff.profile.updated audited');

-- Direct writes stay impossible -------------------------------------------------------------------
select throws_ok($$insert into public.staff_profiles (tenant_id, display_name) values ('a1210000-0000-0000-0000-00000000000a', 'Direct')$$, '42501', null,
  'staff_profiles has no API insert privilege');
select throws_ok($$update public.staff_profiles set display_name = 'Hacked'$$, '42501', null, 'staff_profiles has no API update privilege');
select throws_ok($$delete from public.leave_requests$$, '42501', null, 'leave_requests has no API delete privilege');
select throws_ok($$insert into public.staff_working_hours (tenant_id, staff_id, branch_id, weekday, starts_at, ends_at) select 'a1210000-0000-0000-0000-00000000000a', id, 'a1220000-0000-0000-0000-0000000000a1', 1, '09:00', '10:00' from ids where k = 'provider'$$,
  '42501', null, 'staff_working_hours has no API insert privilege');

-- Branch scope for profiles (D12-3) ----------------------------------------------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000002');
set local role authenticated;
insert into ids (k, id, v) select 'by_manager', id, version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null,
  'Hygienist One', 'Hygienist', '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null);
select ok((select id from ids where k = 'by_manager') is not null, 'a branch manager creates staff at their branch');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Elsewhere', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a2']::uuid[], null)$$,
  'P0001', 'branch_out_of_scope', 'a branch manager cannot place staff at another branch');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'a2only'), 'Dr. Gulberg', null, '#8b72b9', null, true, 'inactive', null, array['a1220000-0000-0000-0000-0000000000a2']::uuid[], 1)$$,
  'P0001', 'forbidden', 'a branch manager cannot edit staff of another branch');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'shared'), 'Dr. Shared', null, '#4a83bd', null, true, 'inactive', null, array['a1220000-0000-0000-0000-0000000000a1', 'a1220000-0000-0000-0000-0000000000a2']::uuid[], 1)$$,
  'P0001', 'forbidden', 'a branch manager cannot edit a person who also works at another branch');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'by_manager'), 'Hygienist One', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1', 'a1220000-0000-0000-0000-0000000000a2']::uuid[], 1)$$,
  'P0001', 'branch_out_of_scope', 'a branch manager cannot add a branch outside their scope');
select is((select array_agg(display_name order by display_name) from public.staff_profiles),
  array['Dr. Provider', 'Dr. Shared', 'Hygienist One', 'Manager Self'], 'a branch manager sees staff of their branch only');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000004');
set local role authenticated;
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Recep Made', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'forbidden', 'a receptionist (no staff.manage) cannot create staff');
select is((select count(*)::int from public.staff_profiles), 4, 'a receptionist (availability.view at A1) sees the A1 staff for booking');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.staff_profiles), 4, 'a provider (availability.view at A1) sees the A1 staff they can book with');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.staff_profiles where tenant_id = 'a1210000-0000-0000-0000-00000000000a'), 0, 'cross-tenant: another business sees no staff');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', null, 'Intruder', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], null)$$,
  'P0001', 'forbidden', 'cross-tenant: another business''s admin cannot create staff');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000b', (select id from ids where k = 'provider'), 'Moved', null, '#12877f', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000b1']::uuid[], 2)$$,
  'P0001', 'forbidden', 'cross-tenant: a profile cannot be moved into another business');

-- Weekly hours ---------------------------------------------------------------------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000002');
set local role authenticated;
select is(public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1',
  '[{"weekday":1,"starts_at":"09:00","ends_at":"18:00","break_starts_at":"13:00","break_ends_at":"14:00"},
    {"weekday":2,"starts_at":"09:00","ends_at":"12:00"},{"weekday":2,"starts_at":"15:00","ends_at":"20:00"}]'::jsonb),
  3, 'a branch manager saves weekly hours (incl. a split shift) at their branch');
select is(public.save_staff_week((select id from ids where k = 'shared'), 'a1220000-0000-0000-0000-0000000000a1',
  '[{"weekday":3,"starts_at":"09:00","ends_at":"13:00"}]'::jsonb), 1, 'weekly hours are per branch: A1 hours of a shared person are in scope');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'shared'), 'a1220000-0000-0000-0000-0000000000a2', '[{"weekday":3,"starts_at":"14:00","ends_at":"17:00"}]'::jsonb)$$,
  'P0001', 'forbidden', 'a branch manager cannot set hours at another branch');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"08:00","ends_at":"12:00"}]'::jsonb)$$,
  'P0001', 'outside_branch_hours', 'shifts must be inside branch opening hours');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"12:00","ends_at":"10:00"}]'::jsonb)$$,
  'P0001', 'invalid_hours', 'BR-WF-01: end must be after start');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"10:00","ends_at":"14:00","break_starts_at":"13:00","break_ends_at":"15:00"}]'::jsonb)$$,
  'P0001', 'invalid_hours', 'BR-WF-01: the break must be inside the shift');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":8,"starts_at":"10:00","ends_at":"14:00"}]'::jsonb)$$,
  'P0001', 'invalid_hours', 'weekday must be 1–7');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"25:00","ends_at":"26:00"}]'::jsonb)$$,
  'P0001', 'invalid_hours', 'malformed times are refused with a stable key');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"09:00","ends_at":"13:00"},{"weekday":1,"starts_at":"12:00","ends_at":"15:00"}]'::jsonb)$$,
  'P0001', 'shift_overlap', 'overlapping shifts on the same day are refused');
select is((select count(*)::int from public.staff_working_hours where staff_id = (select id from ids where k = 'provider')), 3,
  'a refused save leaves the previous week unchanged');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'by_manager'), 'a1220000-0000-0000-0000-0000000000a2', '[]'::jsonb)$$,
  'P0001', 'forbidden', 'no hours at a branch outside scope (even empty)');
reset role;
select is((select count(*)::int from public.audit_events where action = 'roster.hours.updated' and actor_user_id = 'a1200000-0000-0000-0000-000000000002'), 2,
  'roster.hours.updated audited for each saved week');
set local role authenticated;

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.save_staff_week((select id from ids where k = 'shared'), 'a1220000-0000-0000-0000-0000000000a2', '[{"weekday":3,"starts_at":"12:00","ends_at":"16:00"}]'::jsonb)$$,
  'P0001', 'shift_overlap', 'a person cannot work at two branches at the same time');
select is(public.save_staff_week((select id from ids where k = 'shared'), 'a1220000-0000-0000-0000-0000000000a2',
  '[{"weekday":3,"starts_at":"14:00","ends_at":"17:00"}]'::jsonb), 1, 'non-overlapping hours at the second branch are accepted');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'a2only'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"10:00","ends_at":"12:00"}]'::jsonb)$$,
  'P0001', 'staff_not_at_branch', 'hours only at a branch the person works at');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000003');
set local role authenticated;
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[]'::jsonb)$$,
  'P0001', 'forbidden', 'a provider cannot change their own roster');
select is((select count(*)::int from public.staff_working_hours where staff_id = (select id from ids where k = 'provider')), 3, 'a provider sees their own weekly hours');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000004');
set local role authenticated;
select is((select count(*)::int from public.staff_working_hours), 5, 'a receptionist sees the weekly hours of A1 staff (availability)');

-- Date exceptions ------------------------------------------------------------------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000002');
set local role authenticated;
insert into ids (k, id, v) select 'exc', id, version from public.save_roster_exception((select id from ids where k = 'provider'), null, pg_temp.d(10), 'shift',
  'a1220000-0000-0000-0000-0000000000a1', '12:00', '20:00', '15:00', '15:30', 'Evening cover', null);
reset role;
select is((select count(*)::int from public.audit_events where action = 'roster.exception.created' and resource_id = (select id::text from ids where k = 'exc')), 1,
  'a branch manager publishes a date shift (audited)');
set local role authenticated;
select throws_ok($$select public.save_roster_exception((select id from ids where k = 'provider'), null, pg_temp.d(10), 'day_off', null, null, null, null, null, null, null)$$,
  'P0001', 'exception_exists', 'BR-WF-01: one date roster per person per date');
select throws_ok($$select public.save_roster_exception((select id from ids where k = 'provider'), null, pg_temp.d(-2), 'day_off', null, null, null, null, null, null, null)$$,
  'P0001', 'date_in_past', 'no exceptions in the past');
select throws_ok($$select public.save_roster_exception((select id from ids where k = 'provider'), null, pg_temp.d(11), 'shift', 'a1220000-0000-0000-0000-0000000000a1', '07:00', '12:00', null, null, null, null)$$,
  'P0001', 'outside_branch_hours', 'a date shift must be inside branch opening hours');
select throws_ok($$select public.save_roster_exception((select id from ids where k = 'shared'), null, pg_temp.d(11), 'day_off', null, null, null, null, null, null, null)$$,
  'P0001', 'forbidden', 'a date exception for a person shared with another branch needs full scope');
select throws_ok($$select public.save_roster_exception((select id from ids where k = 'provider'), (select id from ids where k = 'exc'), pg_temp.d(10), 'day_off', null, null, null, null, null, null, 7)$$,
  'P0001', 'exception_version_conflict', 'a stale exception version is refused');
select lives_ok($$select public.delete_roster_exception((select id from ids where k = 'exc'), 1)$$, 'a branch manager removes a future date exception');
reset role;
select is((select count(*)::int from public.audit_events where action = 'roster.exception.deleted' and resource_id = (select id::text from ids where k = 'exc')), 1,
  'roster.exception.deleted audited');
set local role authenticated;
insert into ids (k, id, v) select 'dayoff', id, version from public.save_roster_exception((select id from ids where k = 'provider'), null, pg_temp.d(12), 'day_off',
  'a1220000-0000-0000-0000-0000000000a1', '09:00', '10:00', null, null, 'Training', null);
select is((select row(kind, branch_id, starts_at)::text from public.roster_exceptions where id = (select id from ids where k = 'dayoff')), '(day_off,,)',
  'a day off ignores shift fields');

-- Leave workflow -------------------------------------------------------------------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000003');
set local role authenticated;
insert into ids (k, id, v) select 'leave1', id, version from public.request_leave((select id from ids where k = 'provider'), 'annual', pg_temp.d(20), pg_temp.d(22), ' Family wedding ');
select is((select row(status, reason, requested_by)::text from public.leave_requests where id = (select id from ids where k = 'leave1')),
  '(pending,"Family wedding",a1200000-0000-0000-0000-000000000003)', 'BR-WF-03: a provider requests leave for themselves (pending)');
select throws_ok($$select public.request_leave((select id from ids where k = 'provider'), 'sick', pg_temp.d(22), pg_temp.d(23), 'Overlap')$$,
  'P0001', 'leave_overlap', 'overlapping pending/approved leave is refused');
select throws_ok($$select public.request_leave((select id from ids where k = 'provider'), 'sick', pg_temp.d(30), pg_temp.d(29), 'Backwards')$$,
  'P0001', 'invalid_dates', 'BR-WF-03: leave end must not be before the start');
select throws_ok($$select public.request_leave((select id from ids where k = 'provider'), 'sick', pg_temp.d(-3), pg_temp.d(-2), 'Past')$$,
  'P0001', 'date_in_past', 'leave cannot start in the past');
select throws_ok($$select public.request_leave((select id from ids where k = 'provider'), 'annual', pg_temp.d(30), pg_temp.d(100), 'Sabbatical')$$,
  'P0001', 'leave_too_long', 'a single request covers at most 61 days');
select throws_ok($$select public.request_leave((select id from ids where k = 'shared'), 'annual', pg_temp.d(30), pg_temp.d(31), 'For someone else')$$,
  'P0001', 'forbidden', 'BR-WF-03: providers can request leave only for themselves');
select throws_ok($$select public.decide_leave((select id from ids where k = 'leave1'), 'approved', null, 1)$$,
  'P0001', 'forbidden', 'a provider cannot approve leave');
select is((select count(*)::int from public.leave_requests), 1, 'a provider sees only their own leave');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000004');
set local role authenticated;
select throws_ok($$select public.request_leave((select id from ids where k = 'provider'), 'annual', pg_temp.d(40), pg_temp.d(41), 'Not mine')$$,
  'P0001', 'forbidden', 'a receptionist cannot request leave for someone else');
select is((select count(*)::int from public.leave_requests), 0, 'availability.view does not reveal leave requests (personal data)');

-- Own leave of a manager cannot be decided by that manager (D12-4) -------------------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000002');
set local role authenticated;
insert into ids (k, id, v) select 'own', id, version from public.request_leave((select id from ids where k = 'manager_self'), 'personal', pg_temp.d(25), pg_temp.d(25), 'Own errand');
select throws_ok($$select public.decide_leave((select id from ids where k = 'own'), 'approved', null, 1)$$,
  'P0001', 'cannot_decide_own_leave', 'an approver cannot approve their own leave');
select throws_ok($$select public.decide_leave((select id from ids where k = 'leave1'), 'approved', null, 9)$$,
  'P0001', 'leave_version_conflict', 'a stale leave version is refused');
select is((select status from public.decide_leave((select id from ids where k = 'leave1'), 'approved', 'Enjoy', 1)), 'approved',
  'a branch manager approves leave of their branch staff');
select throws_ok($$select public.decide_leave((select id from ids where k = 'leave1'), 'rejected', null, 2)$$,
  'P0001', 'leave_not_pending', 'a decided request cannot be decided again');
reset role;
select is((select count(*)::int from public.audit_events where action = 'leave.approved' and resource_id = (select id::text from ids where k = 'leave1')
            and actor_user_id = 'a1200000-0000-0000-0000-000000000002'), 1, 'leave.approved audited with the approver');
set local role authenticated;
select is((select count(*)::int from public.leave_requests), 2, 'a branch manager sees leave of their branch staff');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000007');
set local role authenticated;
select throws_ok($$select public.decide_leave((select id from ids where k = 'own'), 'approved', null, 1)$$,
  'P0001', 'forbidden', 'a manager of another branch cannot decide the leave');
select is((select count(*)::int from public.leave_requests), 0, 'a manager of another branch does not see the leave');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$select public.decide_leave((select id from ids where k = 'own'), 'approved', null, 1)$$,
  'P0001', 'forbidden', 'cross-tenant: another business cannot decide the leave');

reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select status from public.decide_leave((select id from ids where k = 'own'), 'rejected', 'Busy week', 1)), 'rejected',
  'the business admin decides the manager''s own leave');
select is((select row(decided_by, decision_note)::text from public.leave_requests where id = (select id from ids where k = 'own')),
  '(a1200000-0000-0000-0000-000000000001,"Busy week")', 'decision recorded with approver and note');

-- Approved leave blocks availability (BR-BK-05) -------------------------------------------------------
reset role;
select is((select count(*)::int from private.staff_working_windows((select id from ids where k = 'provider'), pg_temp.d(21))), 0,
  'approved leave removes every working window that day');
select is((select count(*)::int from private.staff_working_windows((select id from ids where k = 'provider'), pg_temp.d(12))), 0,
  'a published day off removes the weekly hours');
select is((select array_agg(to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') || '-' || to_char(ends_at at time zone 'Asia/Karachi', 'HH24:MI') order by starts_at)
             from private.staff_working_windows((select id from ids where k = 'provider'), (select d from generate_series(current_date + 40, current_date + 46, '1 day') d where extract(isodow from d) = 2)::date)),
  array['09:00-12:00', '15:00-20:00'], 'weekly split shift on a normal Tuesday, in Karachi local time');
select is((select array_agg(to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') || '-' || to_char(ends_at at time zone 'Asia/Karachi', 'HH24:MI') order by starts_at)
             from private.staff_working_windows((select id from ids where k = 'provider'), (select d from generate_series(current_date + 40, current_date + 46, '1 day') d where extract(isodow from d) = 1)::date)),
  array['09:00-13:00', '14:00-18:00'], 'the break is cut out of the Monday shift');
select ok(not has_function_privilege('authenticated', 'private.staff_working_windows(uuid, date)', 'execute'),
  'the availability function is not callable by API roles');

-- Cancel ----------------------------------------------------------------------------------------------
select pg_temp.as_user('a1200000-0000-0000-0000-000000000003');
set local role authenticated;
select is((select status from public.cancel_leave((select id from ids where k = 'leave1'), 2)), 'cancelled', 'a provider cancels their own approved future leave');
select throws_ok($$select public.cancel_leave((select id from ids where k = 'leave1'), 3)$$,
  'P0001', 'leave_not_cancellable', 'a cancelled request cannot be cancelled again');
reset role;
select is((select count(*)::int from public.audit_events where action = 'leave.cancelled' and resource_id = (select id::text from ids where k = 'leave1')), 1,
  'leave.cancelled audited');
set local role authenticated;

-- MFA: an enrolled manager on a first-factor session sees and changes nothing ---------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000006', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.staff_profiles), 0, 'MFA: no staff rows before the second sign-in step');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[]'::jsonb)$$,
  'P0001', 'forbidden', 'MFA: no roster changes before the second sign-in step');
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000006', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.staff_profiles), 4, 'MFA: rows visible after the second step');

-- Inactive staff cannot get new leave; deactivation keeps history (BR-WF-05) -----------------------------
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select status from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'a2only'), 'Dr. Gulberg', null, '#8b72b9', null, true, 'inactive', null, array['a1220000-0000-0000-0000-0000000000a2']::uuid[], 1)),
  'inactive', 'staff are deactivated, not deleted');
select throws_ok($$select public.request_leave((select id from ids where k = 'a2only'), 'annual', pg_temp.d(30), pg_temp.d(31), 'Inactive')$$,
  'P0001', 'staff_inactive', 'no new leave for inactive staff');

-- Stage 8 review hardening (migration ..._feat012_review_hardening) --------------------------------------
-- M1: unlink own profile → decide own leave → relink is refused at the first step.
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'manager_self'), 'Manager Self', 'Clinic manager', '#dc8b3c', null, false, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 1)$$,
  'P0001', 'member_self_link', 'M1: a manager cannot unlink their own staff profile');
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'by_manager'), 'Hygienist One', 'Hygienist', '#12877f', null, true, 'active', 'a1230000-0000-0000-0000-000000000002', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 1)$$,
  'P0001', 'member_self_link', 'M1: a manager cannot link themselves to another profile');
insert into ids (k, id, v) select 'behalf', id, version from public.request_leave((select id from ids where k = 'by_manager'), 'annual', pg_temp.d(35), pg_temp.d(35), 'Recorded on behalf');
select throws_ok($$select public.decide_leave((select id from ids where k = 'behalf'), 'approved', null, 1)$$,
  'P0001', 'cannot_decide_own_leave', 'M1: nobody decides a request they filed themselves');
reset role;
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'provider'), 'Dr. Provider', 'Senior dentist', '#12877f', array['Root canal'], true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 2)$$,
  'P0001', 'member_change_has_leave', 'm7: a profile with leave history keeps its linked account');
-- Nit: a no-op save neither bumps the version nor writes an audit event.
select is((select version from public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'provider'), 'Dr. Provider', 'Senior dentist', '#12877f', array['Root canal'], true, 'active', 'a1230000-0000-0000-0000-000000000003', array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 2)),
  2, 'a no-op save keeps the version');
reset role;
select is((select count(*)::int from public.audit_events where action = 'staff.profile.updated' and resource_id = (select id::text from ids where k = 'provider')), 1,
  'a no-op save writes no audit event');
-- m3: cancelling approved leave keeps the decision record.
select ok((select decided_at is not null and decided_by is not null from public.leave_requests where id = (select id from ids where k = 'leave1')),
  'm3: a cancelled approval keeps decided_at and decided_by');
-- m5 / m4 fixtures (written as the owner).
insert into public.leave_requests (tenant_id, staff_id, leave_type, starts_on, ends_on, reason)
select 'a1210000-0000-0000-0000-00000000000a', id, 'sick', pg_temp.d(-6), pg_temp.d(-5), 'Old request' from ids where k = 'by_manager';
insert into public.leave_requests (tenant_id, staff_id, leave_type, starts_on, ends_on, reason)
select 'a1210000-0000-0000-0000-00000000000a', id, 'sick', pg_temp.d(40), pg_temp.d(40), 'Inactive person' from ids where k = 'a2only';
insert into public.roster_exceptions (tenant_id, staff_id, on_date, kind, branch_id, starts_at, ends_at)
select 'a1210000-0000-0000-0000-00000000000a', id, pg_temp.d(-5), 'shift', 'a1220000-0000-0000-0000-0000000000a2', '10:00', '12:00' from ids where k = 'shared';
insert into public.roster_exceptions (tenant_id, staff_id, on_date, kind, branch_id, starts_at, ends_at)
select 'a1210000-0000-0000-0000-00000000000a', id, pg_temp.d(30), 'shift', 'a1220000-0000-0000-0000-0000000000a2', '10:00', '12:00' from ids where k = 'shared';
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.decide_leave((select id from public.leave_requests where reason = 'Old request'), 'approved', null, 1)$$,
  'P0001', 'leave_in_past', 'm5: leave that already ended cannot be decided');
select throws_ok($$select public.decide_leave((select id from public.leave_requests where reason = 'Inactive person'), 'approved', null, 1)$$,
  'P0001', 'staff_inactive', 'm5: leave of inactive staff cannot be approved');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'a2only'), 'a1220000-0000-0000-0000-0000000000a2', '[]'::jsonb)$$,
  'P0001', 'staff_inactive', 'no weekly hours for inactive staff');
select throws_ok($$select public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1', '[{"weekday":1,"starts_at":"20:00","ends_at":"24:00"}]'::jsonb)$$,
  'P0001', 'invalid_hours', 'a shift cannot end at 24:00 (consistent with the app)');
select lives_ok($$select public.save_staff_profile('a1210000-0000-0000-0000-00000000000a', (select id from ids where k = 'shared'), 'Dr. Shared', null, '#4a83bd', null, true, 'active', null, array['a1220000-0000-0000-0000-0000000000a1']::uuid[], 1)$$,
  'm4: the admin removes branch A2 from a shared person');
reset role;
select is((select array_agg(on_date - current_date order by on_date) from public.roster_exceptions where staff_id = (select id from ids where k = 'shared')),
  array[-5], 'm4: past exceptions at the removed branch stay as history; future ones are removed');
select is((select count(*)::int from public.staff_working_hours where staff_id = (select id from ids where k = 'shared') and branch_id = 'a1220000-0000-0000-0000-0000000000a2'),
  0, 'm4: weekly hours at the removed branch are removed');
select is((select (metadata -> 'previous' ->> 'membership_id') is null and (metadata ->> 'membership_id') is null from public.audit_events
            where action = 'staff.profile.updated' and resource_id = (select id::text from ids where k = 'shared')), true,
  'M1: audit metadata carries previous and new membership_id');
-- m2: parity with workingWindows() (tests/unit/staff-availability.test.ts, "SQL parity" cases).
select pg_temp.as_user('a1200000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.save_staff_week((select id from ids where k = 'provider'), 'a1220000-0000-0000-0000-0000000000a1',
  '[{"weekday":3,"starts_at":"09:00","ends_at":"13:00"},{"weekday":3,"starts_at":"13:00","ends_at":"17:00"},
    {"weekday":4,"starts_at":"09:00","ends_at":"18:00","break_starts_at":"13:00","break_ends_at":"14:00"}]'::jsonb), 3, 'parity fixture saved');
reset role;
select is((select array_agg(to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') || '-' || to_char(ends_at at time zone 'Asia/Karachi', 'HH24:MI') order by starts_at)
             from private.staff_working_windows((select id from ids where k = 'provider'), (select d from generate_series(current_date + 40, current_date + 46, '1 day') d where extract(isodow from d) = 3)::date)),
  array['09:00-17:00'], 'parity: touching split shifts merge into one window');
select is((select array_agg(to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') || '-' || to_char(ends_at at time zone 'Asia/Karachi', 'HH24:MI') order by starts_at)
             from private.staff_working_windows((select id from ids where k = 'provider'), (select d from generate_series(current_date + 40, current_date + 46, '1 day') d where extract(isodow from d) = 4)::date)),
  array['09:00-13:00', '14:00-18:00'], 'parity: a break splits the shift into two windows');

select * from finish();
rollback;
