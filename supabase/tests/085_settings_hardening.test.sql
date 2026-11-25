-- FEAT-010 Stage 8 review: service_role tenant writes (1), integral JSON numbers (2), hidden characters
-- (3), reserved business names (5), no-op branch saves (nit).
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email, aud, role) values
  ('f6000000-0000-0000-0000-000000000001', 'admin.h@f010.test', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('f7000000-0000-0000-0000-00000000000a', 'f010-h', 'Hardening Clinic', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f8000000-0000-0000-0000-0000000000a1', 'f7000000-0000-0000-0000-00000000000a', 'H One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('f9000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-00000000000a', 'f6000000-0000-0000-0000-000000000001');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'f7000000-0000-0000-0000-00000000000a', 'f9000000-0000-0000-0000-000000000001', id
  from public.roles where tenant_id is null and key = 'business_admin';
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
delete from private.rate_limits;

create function pg_temp.s(p jsonb default '{}') returns jsonb language sql as $$
  select '{"default_opens_at":"09:00","default_closes_at":"20:00","slot_minutes":30,"cancel_hours":12,"lead_hours":1,
           "deposit_percent":20,"require_deposit":false,"allow_online":true,"send_reminders":true,"notifications":true,
           "default_daily_capacity":10,"max_extra_patients":5,"allow_extended_shifts":false}'::jsonb || p;
$$;
grant execute on function pg_temp.s(jsonb) to authenticated;

-- 1. service_role can write tenants (the CHECK constraint helpers are executable) -----------------------
set local role service_role;
select lives_ok($$insert into public.tenants (id, slug, name, industry, settings)
                  values ('f7000000-0000-0000-0000-00000000000b', 'f010-h2', 'Provisioned Salon', 'Beauty Salon', '{"slot_minutes":15}')$$,
  'R1: service_role can insert a tenant with settings');
select lives_ok($$update public.tenants set settings = '{"slot_minutes":45,"lead_hours":2}', address = 'Gulberg, Lahore'
                   where id = 'f7000000-0000-0000-0000-00000000000b'$$,
  'R1: service_role can update tenant settings and address');
select throws_ok($$update public.tenants set settings = '{"slot_minutes":7}' where id = 'f7000000-0000-0000-0000-00000000000b'$$,
  '23514', null, 'R1: ... and the CHECK constraint still applies to service_role');
reset role;

-- 2. Integral JSON numbers only ---------------------------------------------------------------------------
select throws_ok($$update public.tenants set settings = '{"slot_minutes":30.0}' where id = 'f7000000-0000-0000-0000-00000000000b'$$,
  '23514', null, 'R2: 30.0 is not stored as a slot size');
select is((select ('1e1'::jsonb)::text), '10', 'R2: jsonb itself normalises exponent notation (1e1 → 10), so it is stored as an integer');

select set_config('request.jwt.claims', '{"sub":"f6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select throws_ok($$select public.update_business_settings('f7000000-0000-0000-0000-00000000000a', 'Hardening Clinic', null, null, null, pg_temp.s('{"deposit_percent":20.0}'), 1)$$,
  'P0001', 'invalid_setting', 'R2: the RPC refuses 20.0');
select throws_ok($$select public.update_business_settings('f7000000-0000-0000-0000-00000000000a', 'Hardening Clinic', null, null, null, pg_temp.s('{"slot_minutes":12.000}'), 1)$$,
  'P0001', 'invalid_setting', 'R2: the RPC refuses 12.000');

-- 3. Hidden characters in free text ---------------------------------------------------------------------
select throws_ok($$select public.update_business_settings('f7000000-0000-0000-0000-00000000000a', 'Hardening Clinic', null, null, E'Main ‮Road, Lahore', pg_temp.s(), 1)$$,
  'P0001', 'invalid_address', 'R3: a bidi override in the business address is refused');
select throws_ok($$select public.save_branch('f7000000-0000-0000-0000-00000000000a', null, 'H Two', 'Lahore', E'Block​ G', null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'invalid_address', 'R3: a zero-width space in a branch address is refused');
select throws_ok($$select public.save_branch('f7000000-0000-0000-0000-00000000000a', null, E'H­Two', 'Lahore', null, null, '09:00', '18:00', 'active', null)$$,
  'P0001', 'invalid_name', 'R3: a soft hyphen in a branch name is refused');

-- 5. Reserved business names ----------------------------------------------------------------------------
select throws_ok($$select public.update_business_settings('f7000000-0000-0000-0000-00000000000a', 'Service-Ops Support', null, null, null, pg_temp.s(), 1)$$,
  'P0001', 'business_name_reserved', 'R5: names that look like the platform are refused');
select is(public.update_business_settings('f7000000-0000-0000-0000-00000000000a', 'Hardening Clinic', null, null, 'Main Road, Lahore', pg_temp.s('{"slot_minutes":20}'), 1), 2,
  'a valid save still works');

-- Nit: a save without changes keeps the version and writes no audit event ------------------------------
select is(public.save_branch('f7000000-0000-0000-0000-00000000000a', 'f8000000-0000-0000-0000-0000000000a1', 'H One', 'Lahore', null, null, '09:00', '20:00', 'active', 1),
  'f8000000-0000-0000-0000-0000000000a1'::uuid, 'an unchanged branch save succeeds');
reset role;
select is((select version from public.branches where id = 'f8000000-0000-0000-0000-0000000000a1'), 1, 'nit: ... without a new version');
select is((select count(*)::int from public.audit_events where resource_id = 'f8000000-0000-0000-0000-0000000000a1'), 0, 'nit: ... and without an audit event');

-- Direct writes as the owner role still meet the hidden-character constraint -----------------------------
select throws_ok($$update public.branches set address = E'Block﻿G' where id = 'f8000000-0000-0000-0000-0000000000a1'$$,
  '23514', null, 'R3: the table constraint refuses hidden characters even outside the RPC');

select * from finish();
rollback;
