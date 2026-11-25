-- FEAT-010: business settings & branches. Who may read and write, cross-tenant isolation, branch scope,
-- organization-wide authority, D-07 (aal2), strict settings validation, BR-WF-06, unique branch names,
-- last-active-branch guard, optimistic versions, rate limit and audit events with before/after values.
begin;
create extension if not exists pgtap with schema extensions;
select plan(59);

-- Fixtures ----------------------------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('f1000000-0000-0000-0000-000000000001', 'admin.a@f010.test', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000002', 'manager.a@f010.test', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000003', 'recep.a@f010.test', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000004', 'admin.b@f010.test', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000005', 'branchboss.a@f010.test', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('f2000000-0000-0000-0000-00000000000a', 'f010-a', 'Settings Test A', 'Dental Clinic', 'active'),
  ('f2000000-0000-0000-0000-00000000000b', 'f010-b', 'Settings Test B', 'Beauty Salon', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f3000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', 'A One', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000a2', 'f2000000-0000-0000-0000-00000000000a', 'A Two', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-00000000000b', 'B One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('f4000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000001'),
  ('f4000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002'),
  ('f4000000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000003'),
  ('f4000000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000004'),
  ('f4000000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000005');
-- A branch-scoped custom role that (wrongly) bundles the business-wide settings permissions.
insert into public.roles (id, tenant_id, key, name, scope, view_mode) values
  ('f5000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', null, 'Branch Boss', 'branch', 'full');
insert into public.role_permissions (role_id, permission_code) values
  ('f5000000-0000-0000-0000-0000000000a1', 'branch.manage'), ('f5000000-0000-0000-0000-0000000000a1', 'settings.manage'),
  ('f5000000-0000-0000-0000-0000000000a1', 'branch.view');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('f4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('f4000000-0000-0000-0000-000000000002', 'branch_manager', 'f3000000-0000-0000-0000-0000000000a2'),
               ('f4000000-0000-0000-0000-000000000003', 'receptionist', 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000004', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id) values
  ('f2000000-0000-0000-0000-00000000000a', 'f4000000-0000-0000-0000-000000000005', 'f5000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a1');
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
delete from private.rate_limits;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
-- A complete, valid settings object with overrides.
create function pg_temp.s(p jsonb default '{}') returns jsonb language sql as $$
  select '{"default_opens_at":"09:00","default_closes_at":"20:00","slot_minutes":30,"cancel_hours":12,"lead_hours":1,
           "deposit_percent":20,"require_deposit":false,"allow_online":true,"send_reminders":true,"notifications":true,
           "default_daily_capacity":10,"max_extra_patients":5,"allow_extended_shifts":true}'::jsonb || p;
$$;
grant execute on function pg_temp.as_user(text, text), pg_temp.s(jsonb) to authenticated;
create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;

-- Business settings: the owner ----------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.update_business_settings('f2000000-0000-0000-0000-00000000000a', '  Settings   Test A ', '0300-1112244',
            'hello@a.f010.test', 'Main Boulevard, Lahore', pg_temp.s('{"cancel_hours":24}'), 1), 2,
  'AC-010-01: the owner saves profile and settings; the version increments');
select is((select settings ->> 'cancel_hours' from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'), '24',
  'AC-010-01: settings are stored');
select is((select name from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'), 'Settings Test A',
  'the business name is normalised (whitespace collapsed)');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 1)$$,
  'P0001', 'version_conflict', 'AC-010-08: a stale version is refused');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"theme":"dark"}'), 2)$$,
  'P0001', 'unknown_setting', 'AC-010-03: unknown keys are refused');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"default_closes_at":"09:00"}'), 2)$$,
  'P0001', 'invalid_hours', 'AC-010-03: closing time must be after opening time');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"default_opens_at":"9am"}'), 2)$$,
  'P0001', 'invalid_setting', 'AC-010-03: times must be HH:MM');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"slot_minutes":25}'), 2)$$,
  'P0001', 'invalid_setting', 'AC-010-03: slot size must be one of the offered intervals');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"max_extra_patients":31}'), 2)$$,
  'P0001', 'invalid_setting', 'BR-WF-04: extra patient capacity is 0–30');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"cancel_hours":"12"}'), 2)$$,
  'P0001', 'invalid_setting', 'AC-010-03: numbers must be JSON numbers, not strings');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"lead_hours":1.5}'), 2)$$,
  'P0001', 'invalid_setting', 'AC-010-03: hours are whole numbers');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s() - 'lead_hours', 2)$$,
  'P0001', 'settings_incomplete', 'AC-010-03: every setting must be sent');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s('{"require_deposit":true,"deposit_percent":0}'), 2)$$,
  'P0001', 'deposit_percent_required', 'AC-010-03: a required deposit needs a percentage');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, 'not-an-email', null, pg_temp.s(), 2)$$,
  'P0001', 'invalid_email', 'AC-010-02: contact email is validated');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', E'Bad​Name', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'invalid_name', 'AC-010-02: invisible characters in the name are refused');
select throws_ok($$update public.tenants set settings = '{}' where id = 'f2000000-0000-0000-0000-00000000000a'$$,
  '42501', null, 'AC-010-04: tenants cannot be written directly');
select is((select count(*)::int from public.tenants where id = 'f2000000-0000-0000-0000-00000000000b'), 0,
  'AC-010-05: the owner cannot read another business');

-- Business settings: everyone else ---------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Hijack', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'forbidden', 'AC-010-05: another business''s admin cannot change these settings');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000b', 'Settings Test B', null, null, null, pg_temp.s(), 1)$$,
  'P0001', 'extended_shifts_medical_only', 'BR-WF-02: extended shifts are for healthcare businesses only');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000b', 'SETTINGS test a', null, null, null, pg_temp.s('{"allow_extended_shifts":false}'), 1)$$,
  'P0001', 'business_name_taken', 'BR-TN-01: business names stay unique (case-insensitive)');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'forbidden', 'AC-010-06: a Branch Manager cannot change business settings');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'forbidden', 'AC-010-06: a receptionist cannot change business settings');
select is((select (settings ->> 'cancel_hours')::int from public.tenants where id = 'f2000000-0000-0000-0000-00000000000a'), 24,
  'AC-010-10: members can read their business''s booking settings (used by booking)');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000005');
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'forbidden', 'D10-3: settings.manage from a branch-scoped role does not count');

-- D-07: high-privilege writes need aal2 while admin MFA is required -----------------------------------
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok($$select public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 2)$$,
  'P0001', 'forbidden', 'D-07: settings need a two-step-verified session');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Four', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'forbidden', 'D-07: branch changes need a two-step-verified session');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');
select is(public.update_business_settings('f2000000-0000-0000-0000-00000000000a', 'Settings Test A', null, null, null, pg_temp.s(), 2), 3,
  'D-07: an aal2 session may change settings');
reset role;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

-- Database constraint (defence in depth) -------------------------------------------------------------
select throws_ok($$update public.tenants set settings = '{"slot_minutes":30,"theme":"dark"}' where id = 'f2000000-0000-0000-0000-00000000000b'$$,
  '23514', null, 'AC-010-03: the CHECK constraint refuses unknown keys even for the owner role');
select lives_ok($$update public.tenants set settings = '{"slot_minutes":15}' where id = 'f2000000-0000-0000-0000-00000000000b'$$,
  'a partial object is valid (missing keys take defaults)');

-- Audit: settings.updated with before/after -------------------------------------------------------------
select is((select array[metadata #>> '{before,settings,cancel_hours}', metadata #>> '{after,settings,cancel_hours}',
                        metadata #>> '{after,contact_email}']
             from public.audit_events where action = 'settings.updated' and tenant_id = 'f2000000-0000-0000-0000-00000000000a'
            order by id limit 1),
  array['12', '24', 'hello@a.f010.test'], 'AC-010-09: settings.updated records before and after values');
select is((select count(*)::int from public.audit_events where action = 'settings.updated' and tenant_id in ('f2000000-0000-0000-0000-00000000000a', 'f2000000-0000-0000-0000-00000000000b')), 2,
  'AC-010-09: refused attempts write no success audit event');

-- Branches: the owner ----------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'a3', public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Three', 'Lahore',
  'Model Town, Lahore', '042-30011005', '10:00', '19:00', 'active', null);
select is((select array[name, city, status, opens_at::text, closes_at::text] from public.branches where id = (select id from ids where k = 'a3')),
  array['A Three', 'Lahore', 'active', '10:00:00', '19:00:00'], 'AC-010-11: the owner creates a branch');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, ' a   three ', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'branch_name_taken', 'AC-010-12: branch names are unique per business (case and spaces ignored)');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Four', 'Lahore', null, null, '18:00', '09:00', 'active', null)$$,
  'P0001', 'invalid_hours', 'BR-WF-06: closing time must be after opening time');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Four', 'Lahore', null, null, '09:00', '09:00', 'active', null)$$,
  'P0001', 'invalid_hours', 'BR-WF-06: equal times are refused');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Four', 'Lahore', null, 'call me', '09:00', '18:00', 'active', null)$$,
  'P0001', 'invalid_phone', 'AC-010-11: phone numbers are validated');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Four', 'Lahore', null, null, '09:00', '18:00', 'suspended', null)$$,
  'P0001', 'invalid_status', 'new branches start active');
select lives_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'a3'), 'A Three Renamed', 'Lahore',
                    'Model Town, Lahore', '042-30011005', '10:00', '20:00', 'active', 1)$$, 'AC-010-13: the owner edits a branch');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'a3'), 'A Three Again', 'Lahore',
                    null, null, '10:00', '20:00', 'active', 1)$$, 'P0001', 'version_conflict', 'AC-010-08: a stale branch version is refused');
select lives_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'a3'), 'A Three Renamed', 'Lahore',
                    'Model Town, Lahore', '042-30011005', '10:00', '20:00', 'suspended', 2)$$, 'AC-010-14: the owner suspends a branch');
select lives_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'a3'), 'A Three Renamed', 'Lahore',
                    'Model Town, Lahore', '042-30011005', '10:00', '20:00', 'active', 3)$$, 'AC-010-14: the owner reactivates a branch');
select throws_ok($$insert into public.branches (tenant_id, name, city) values ('f2000000-0000-0000-0000-00000000000a', 'Direct', 'Lahore')$$,
  '42501', null, 'D10-5: branches cannot be inserted directly (audit cannot be bypassed)');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000b', 'f3000000-0000-0000-0000-0000000000a1', 'A One', 'Lahore', null, null, '09:00', '18:00', 'active', 1)$$,
  'P0001', 'forbidden', 'AC-010-05: the owner cannot write branches of another business');

-- Last active branch guard ---------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000b', 'f3000000-0000-0000-0000-0000000000b1', 'B One', 'Lahore', null, null, '09:00', '20:00', 'suspended', 1)$$,
  'P0001', 'last_active_branch', 'AC-010-15: the last active branch cannot be suspended');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000b', 'f3000000-0000-0000-0000-0000000000a1', 'Stolen', 'Lahore', null, null, '09:00', '20:00', 'active', 1)$$,
  'P0001', 'branch_not_found', 'AC-010-05: a branch id from another business is not found');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', 'f3000000-0000-0000-0000-0000000000a1', 'Stolen', 'Lahore', null, null, '09:00', '20:00', 'active', 1)$$,
  'P0001', 'forbidden', 'AC-010-05: another business''s admin cannot edit these branches');

-- Branch scope and other roles --------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', 'f3000000-0000-0000-0000-0000000000a2', 'A Two', 'Lahore', null, null, '08:00', '20:00', 'active', 1)$$,
  'P0001', 'forbidden', 'AC-010-06: a Branch Manager cannot edit even their own branch');
select is((select array[organization_wide::text, array_to_string(branch_ids, ',')] from public.my_branch_scope('f2000000-0000-0000-0000-00000000000a', 'branch.view')),
  array['false', 'f3000000-0000-0000-0000-0000000000a2'], 'AC-010-16: a Branch Manager''s branch.view covers their branch only');
select is((select array[organization_wide::text, array_to_string(branch_ids, ',')] from public.my_branch_scope('f2000000-0000-0000-0000-00000000000a', 'branch.manage')),
  array['false', ''], 'AC-010-16: a Branch Manager has no branch.manage scope');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'Recep', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'forbidden', 'AC-010-06: a receptionist cannot create branches');
select is((select array[organization_wide::text, array_to_string(branch_ids, ',')] from public.my_branch_scope('f2000000-0000-0000-0000-00000000000a', 'branch.view')),
  array['false', ''], 'AC-010-16: a receptionist has no branch.view scope');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000005');
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'Boss Branch', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'forbidden', 'D10-3: branch.manage from a branch-scoped role does not count');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
select is((select organization_wide from public.my_branch_scope('f2000000-0000-0000-0000-00000000000a', 'branch.manage')), true,
  'AC-010-16: the owner manages branches business-wide');
select is((select organization_wide from public.my_branch_scope('f2000000-0000-0000-0000-00000000000b', 'branch.manage')), false,
  'AC-010-05: ... but not in another business');

-- Rate limit ---------------------------------------------------------------------------------------------
reset role;
insert into private.rate_limits (key, window_start, count)
values ('branch.write:f1000000-0000-0000-0000-000000000001', to_timestamp(floor(extract(epoch from now()) / 3600) * 3600), 60)
on conflict (key, window_start) do update set count = 60;
set local role authenticated;
select throws_ok($$select public.save_branch('f2000000-0000-0000-0000-00000000000a', null, 'A Five', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'rate_limited', 'AC-010-17: branch writes are rate-limited (60 per hour per person)');

-- Audit: branch events with before/after -----------------------------------------------------------------
reset role;
select is((select array_agg(action order by id) from public.audit_events where resource_id = (select id::text from ids where k = 'a3')),
  array['branch.created', 'branch.updated', 'branch.suspended', 'branch.reactivated'],
  'AC-010-18: every branch change is audited');
select is((select array[metadata #>> '{before,name}', metadata #>> '{after,name}', metadata #>> '{after,closes_at}']
             from public.audit_events where action = 'branch.updated' and resource_id = (select id::text from ids where k = 'a3')),
  array['A Three', 'A Three Renamed', '20:00:00'], 'AC-010-18: branch.updated records before and after values');
select is((select array[metadata #>> '{before,status}', metadata #>> '{after,status}']
             from public.audit_events where action = 'branch.suspended' and resource_id = (select id::text from ids where k = 'a3')),
  array['active', 'suspended'], 'AC-010-18: branch.suspended records the status change');
select is((select actor_user_id from public.audit_events where action = 'branch.created' and resource_id = (select id::text from ids where k = 'a3')),
  'f1000000-0000-0000-0000-000000000001'::uuid, 'AC-010-18: the actor is the signed-in person');

select * from finish();
rollback;
