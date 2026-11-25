-- FEAT-011: services & resources (tables, RLS, save/remove RPCs, branch scope, audit).
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

-- Fixtures: business X (branches X1, X2; admin, manager of X1, receptionist of X1, MFA-enrolled admin),
-- business Y (admin). ------------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('f1000000-0000-0000-0000-000000000001', 'admin.x@cat.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000002', 'manager.x1@cat.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000003', 'recep.x1@cat.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000004', 'mfa.x@cat.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000005', 'admin.y@cat.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000006', 'outsider@cat.local', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('f5000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000004', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('f2000000-0000-0000-0000-00000000000a', 'cat-x', 'Catalogue X', 'Dental Clinic', 'active'),
  ('f2000000-0000-0000-0000-00000000000b', 'cat-y', 'Catalogue Y', 'Aesthetic Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f3000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', 'X One', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000a2', 'f2000000-0000-0000-0000-00000000000a', 'X Two', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-00000000000b', 'Y One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('f4000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000001'),
  ('f4000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002'),
  ('f4000000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000003'),
  ('f4000000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000004'),
  ('f4000000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000005');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('f4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('f4000000-0000-0000-0000-000000000002', 'branch_manager', 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000003', 'receptionist', 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000004', 'business_admin', null),
               ('f4000000-0000-0000-0000-000000000005', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid, v integer) on commit drop;
grant all on ids to authenticated;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

-- Admin creates services (FR-011-01) ------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'whitening', id, version from public.save_service('f2000000-0000-0000-0000-00000000000a', null,
  '  Teeth   Whitening ', 'Cosmetic', 'In-chair whitening', 60, 0, 10, 1400000, 500000, true, 'active',
  array['f3000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a2']::uuid[], array['Chair', 'chair '], null);
select is((select row(name, duration_minutes, buffer_after_minutes, price_paisa, deposit_paisa, status, version)::text
             from public.services where id = (select id from ids where k = 'whitening')),
  '("Teeth Whitening",60,10,1400000,500000,active,1)', 'AC-011-01: admin creates a service (name normalised, money in paisa)');
select is((select count(*)::int from public.service_branches where service_id = (select id from ids where k = 'whitening')), 2,
  'AC-011-01: branch offerings saved');
select is((select array_agg(rt.name) from public.service_resource_requirements r join public.resource_types rt on rt.id = r.resource_type_id
            where r.service_id = (select id from ids where k = 'whitening')), array['Chair'],
  'AC-011-01: requirement saved once; resource type created case-insensitively');
select is((select count(*)::int from public.service_categories where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 1,
  'category created on first use');
select is((select count(*)::int from public.audit_events where action = 'service.created' and resource_id = (select id::text from ids where k = 'whitening')
            and actor_user_id = 'f1000000-0000-0000-0000-000000000001' and tenant_id = 'f2000000-0000-0000-0000-00000000000a'),
  1, 'AC-011-09: service.created audited with actor and tenant');
insert into ids select 'consult', id, version from public.save_service('f2000000-0000-0000-0000-00000000000a', null,
  'Consultation', 'cosmetic', null, 30, 5, 0, 250000, 0, true, 'active',
  array['f3000000-0000-0000-0000-0000000000a1']::uuid[], array['Chair'], null);
select is((select row(deposit_paisa is null, category_id = (select category_id from public.services where id = (select id from ids where k = 'whitening')))::text
             from public.services where id = (select id from ids where k = 'consult')),
  '(t,t)', 'deposit 0 means none; categories reused ignoring case');

-- Validation (FR-011-03) ------------------------------------------------------------------------------
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'consultation', 'X', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'service_name_taken', 'service names are unique ignoring case');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Odd', 'Cat', null, 33, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_duration', 'durations must be in 5-minute steps');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Long', 'Cat', null, 605, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_duration', 'durations above 600 minutes are refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Short', 'Cat', null, 0, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_duration', 'BR-WF-07: zero duration is refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Buffered', 'Cat', null, 30, 125, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_buffer', 'buffers above 120 minutes are refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Negative', 'Cat', null, 30, 0, 0, -1, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_price', 'negative prices are refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Huge', 'Cat', null, 30, 0, 0, 1000000001, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_price', 'prices above Rs 10,000,000 are refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Deposit', 'Cat', null, 30, 0, 0, 1000, 2000, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_deposit', 'a deposit cannot exceed the price');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Nowhere', 'Cat', null, 30, 0, 0, 1000, null, true, 'active', array[]::uuid[], null, null)$$,
  'P0001', 'branches_required', 'a service needs at least one branch');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Foreign', 'Cat', null, 30, 0, 0, 1000, null, true, 'active', array['f3000000-0000-0000-0000-0000000000b1']::uuid[], null, null)$$,
  'P0001', 'invalid_branch', 'another business''s branch cannot be offered');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'X', 'Cat', null, 30, 0, 0, 1000, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_name', 'names shorter than 2 characters are refused');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Status', 'Cat', null, 30, 0, 0, 1000, null, true, 'deleted', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_input', 'unknown status is refused');

-- Direct writes stay impossible -----------------------------------------------------------------------
select throws_ok($$insert into public.services (tenant_id, category_id, name, duration_minutes, price_paisa) select 'f2000000-0000-0000-0000-00000000000a', category_id, 'Direct', 30, 0 from public.services limit 1$$,
  '42501', null, 'services have no API insert privilege (the RPC is the only path)');
select throws_ok($$update public.services set price_paisa = 1$$, '42501', null, 'services have no API update privilege');
select throws_ok($$delete from public.resources$$, '42501', null, 'resources have no API delete privilege');

-- Update with versioning ------------------------------------------------------------------------------
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'whitening'), 'Teeth Whitening', 'Cosmetic', null, 60, 0, 10, 1500000, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, 9)$$,
  'P0001', 'version_conflict', 'a stale version is refused');
update ids set v = s.version from public.save_service('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'whitening'),
  'Teeth Whitening', 'Cosmetic', null, 60, 0, 10, 1500000, null, false, 'active',
  array['f3000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a2']::uuid[], array[]::text[], 1) s where k = 'whitening';
select is((select row(price_paisa, deposit_paisa, online_bookable, version)::text from public.services where id = (select id from ids where k = 'whitening')),
  '(1500000,,f,2)', 'AC-011-02: update saves price, clears deposit, bumps version');
select is((select count(*)::int from public.service_resource_requirements where service_id = (select id from ids where k = 'whitening')), 0,
  'requirements can be removed');
select is((select (metadata->'previous'->>'price_paisa') from public.audit_events where action = 'service.updated'
            and resource_id = (select id::text from ids where k = 'whitening')), '1400000', 'service.updated audit keeps the previous price');

-- Cross-tenant ------------------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.services where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 0,
  'AC-011-05: another business''s admin sees none of X''s services');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Intruder', 'Cat', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'forbidden', 'AC-011-05: cannot create services in another business');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000b', (select id from ids where k = 'whitening'), 'Stolen', 'Cat', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000b1']::uuid[], null, 2)$$,
  'P0001', 'not_found', 'AC-011-05: cannot update another business''s service through its own tenant');
select throws_ok($$select public.remove_service((select id from ids where k = 'whitening'), 2)$$,
  'P0001', 'not_found', 'AC-011-05: cannot remove another business''s service');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000006');
select is((select count(*)::int from public.services), 0, 'a signed-in non-member sees no services');

-- Receptionist: reads services, cannot write (AC-011-04) ---------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.services where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 2,
  'AC-011-04: receptionist reads the whole catalogue with prices');
select is((select count(*)::int from public.service_branches where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 3,
  'receptionist reads branch offerings');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Recep', 'Cat', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'forbidden', 'AC-011-04: receptionist cannot create services');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', null, 'f3000000-0000-0000-0000-0000000000a1', 'Chair Z', 'Chair', 1, 'active', null, null)$$,
  'P0001', 'forbidden', 'AC-011-04: receptionist cannot create resources');

-- Branch manager of X1: branch-scoped service management (D11-3) --------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
insert into ids select 'mgr_svc', id, version from public.save_service('f2000000-0000-0000-0000-00000000000a', null,
  'Fluoride Varnish', 'Cosmetic', null, 15, 0, 0, 150000, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null);
select ok((select id from ids where k = 'mgr_svc') is not null, 'D11-3: branch manager creates a service for their branch');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Other Branch', 'Cat', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a2']::uuid[], null, null)$$,
  'P0001', 'branch_forbidden', 'D11-3: branch manager cannot offer a service at another branch');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'whitening'), 'Teeth Whitening', 'Cosmetic', null, 60, 0, 10, 1, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a2']::uuid[], null, 2)$$,
  'P0001', 'branch_forbidden', 'D11-3: branch manager cannot reprice a service offered at another branch');
select throws_ok($$select public.remove_service((select id from ids where k = 'whitening'), 2)$$,
  'P0001', 'branch_forbidden', 'D11-3: branch manager cannot remove a service offered at another branch');

-- Resources: branch scope (FR-011-05/06) ---------------------------------------------------------------
insert into ids select 'chair1', id, version from public.save_resource('f2000000-0000-0000-0000-00000000000a', null,
  'f3000000-0000-0000-0000-0000000000a1', ' Dental  Chair A ', 'chair', 1, 'active', null, null);
select is((select row(r.name, rt.name, r.capacity, r.status)::text from public.resources r join public.resource_types rt on rt.id = r.resource_type_id
            where r.id = (select id from ids where k = 'chair1')),
  '("Dental Chair A",Chair,1,active)', 'AC-011-06: branch manager creates a resource in their branch (existing type reused)');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', null, 'f3000000-0000-0000-0000-0000000000a2', 'Chair B', 'Chair', 1, 'active', null, null)$$,
  'P0001', 'forbidden', 'AC-011-07: branch manager cannot create a resource in another branch');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', null, 'f3000000-0000-0000-0000-0000000000a1', 'dental chair a', 'Chair', 1, 'active', null, null)$$,
  'P0001', 'resource_name_taken', 'resource names are unique per branch ignoring case');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', null, 'f3000000-0000-0000-0000-0000000000a1', 'Big Room', 'Room', 51, 'active', null, null)$$,
  'P0001', 'invalid_capacity', 'capacity above 50 is refused');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', null, 'f3000000-0000-0000-0000-0000000000a1', 'Odd Room', 'Room', 1, 'suspended', null, null)$$,
  'P0001', 'invalid_input', 'unknown resource status is refused');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
insert into ids select 'chair2', id, version from public.save_resource('f2000000-0000-0000-0000-00000000000a', null,
  'f3000000-0000-0000-0000-0000000000a2', 'Dental Chair B', 'Chair', 1, 'maintenance', 'Pump service', null);
select is((select count(*)::int from public.resources where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 2,
  'admin sees resources of every branch');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select is((select array_agg(name) from public.resources where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), array['Dental Chair A'],
  'AC-011-07: branch manager sees only their branch''s resources');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'chair2'), 'f3000000-0000-0000-0000-0000000000a1', 'Dental Chair B', 'Chair', 1, 'active', null, 1)$$,
  'P0001', 'not_found', 'AC-011-07: branch manager cannot move another branch''s resource into theirs');
select throws_ok($$select public.remove_resource((select id from ids where k = 'chair2'), 1)$$,
  'P0001', 'not_found', 'AC-011-07: branch manager cannot remove another branch''s resource');
select is((select service_branch_ids::text || resource_branch_ids::text from public.my_catalog_access('f2000000-0000-0000-0000-00000000000a')),
  '{f3000000-0000-0000-0000-0000000000a1}{f3000000-0000-0000-0000-0000000000a1}', 'my_catalog_access reports the manager''s branches');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000003');
select is((select array_agg(name) from public.resources where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), array['Dental Chair A'],
  'receptionist sees resources of their branch only');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.resources where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 0,
  'AC-011-05: another business sees none of X''s resources');
select throws_ok($$select public.save_resource('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'chair1'), 'f3000000-0000-0000-0000-0000000000a1', 'Hijack', 'Chair', 1, 'active', null, 1)$$,
  'P0001', 'forbidden', 'AC-011-05: cannot update another business''s resource');

-- MFA: an enrolled admin on a one-step session sees nothing (restrictive policy) -----------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004', 'aal1');
select is((select count(*)::int from public.services), 0, 'MFA-enrolled admin without aal2 reads no services');
select throws_ok($$select public.save_service('f2000000-0000-0000-0000-00000000000a', null, 'Aal1', 'Cat', null, 30, 0, 0, 100, null, true, 'active', array['f3000000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'forbidden', 'MFA-enrolled admin without aal2 cannot write');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004', 'aal2');
select is((select count(*)::int from public.services where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 3, 'the same admin with aal2 reads services');

-- Remove: delete when unreferenced, archive/retire when referenced (BR-WF-05, AC-011-08) --------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
select is(public.remove_service((select id from ids where k = 'consult'), 1), 'deleted', 'AC-011-08: an unreferenced service is deleted');
select is((select count(*)::int from public.audit_events where action = 'service.deleted' and resource_id = (select id::text from ids where k = 'consult')), 1,
  'service.deleted audited');
-- Simulate a booking reference (FEAT-014 replaces the hook with real counts). Rolled back with the test.
reset role;
create or replace function private.service_reference_count(p_service_id uuid) returns integer
language sql stable set search_path = '' as $$ select 1 $$;
create or replace function private.resource_reference_count(p_resource_id uuid) returns integer
language sql stable set search_path = '' as $$ select 1 $$;
set local role authenticated;
select is(public.remove_service((select id from ids where k = 'whitening'), 2), 'archived', 'AC-011-08: a referenced service is archived, not deleted');
select is((select row(status, version)::text from public.services where id = (select id from ids where k = 'whitening')), '(archived,3)',
  'the archived service is kept with a new version');
select is(public.remove_resource((select id from ids where k = 'chair2'), 1), 'retired', 'AC-011-08: a referenced resource is retired, not deleted');
select is((select count(*)::int from public.audit_events where action in ('service.archived', 'resource.retired')
            and tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 2, 'AC-011-09: archive and retire are audited');
-- Restoring through save_service is audited as a restore.
select is((select status from public.save_service('f2000000-0000-0000-0000-00000000000a', (select id from ids where k = 'whitening'),
  'Teeth Whitening', 'Cosmetic', null, 60, 0, 10, 1500000, null, true, 'active',
  array['f3000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a2']::uuid[], null, 3)), 'active', 'an archived service can be restored');
select is((select count(*)::int from public.audit_events where action = 'service.restored'), 1, 'service.restored audited');

select * from finish();
rollback;
