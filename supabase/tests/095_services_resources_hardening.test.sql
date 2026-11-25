-- FEAT-011 Stage 8 review fixes: labels (M1), text guard (m1), D11-3 old branches (m3), cross-tenant and
-- suspended branches (m4), audit content (m5), caps on status changes (m6), nits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

insert into auth.users (id, email, aud, role) values
  ('a7100000-0000-0000-0000-000000000001', 'admin.x@hard.local', 'authenticated', 'authenticated'),
  ('a7100000-0000-0000-0000-000000000002', 'manager.x1@hard.local', 'authenticated', 'authenticated'),
  ('a7100000-0000-0000-0000-000000000003', 'manager.x3@hard.local', 'authenticated', 'authenticated'),
  ('a7100000-0000-0000-0000-000000000004', 'admin.y@hard.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('a7200000-0000-0000-0000-00000000000a', 'hard-x', 'Hardening X', 'Dental Clinic', 'active'),
  ('a7200000-0000-0000-0000-00000000000b', 'hard-y', 'Hardening Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a7300000-0000-0000-0000-0000000000a1', 'a7200000-0000-0000-0000-00000000000a', 'X One', 'Lahore', 'active'),
  ('a7300000-0000-0000-0000-0000000000a2', 'a7200000-0000-0000-0000-00000000000a', 'X Two', 'Lahore', 'active'),
  ('a7300000-0000-0000-0000-0000000000a3', 'a7200000-0000-0000-0000-00000000000a', 'X Closed', 'Lahore', 'suspended'),
  ('a7300000-0000-0000-0000-0000000000b1', 'a7200000-0000-0000-0000-00000000000b', 'Y One', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a7400000-0000-0000-0000-000000000001', 'a7200000-0000-0000-0000-00000000000a', 'a7100000-0000-0000-0000-000000000001'),
  ('a7400000-0000-0000-0000-000000000002', 'a7200000-0000-0000-0000-00000000000a', 'a7100000-0000-0000-0000-000000000002'),
  ('a7400000-0000-0000-0000-000000000003', 'a7200000-0000-0000-0000-00000000000a', 'a7100000-0000-0000-0000-000000000003'),
  ('a7400000-0000-0000-0000-000000000004', 'a7200000-0000-0000-0000-00000000000b', 'a7100000-0000-0000-0000-000000000004');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('a7400000-0000-0000-0000-000000000001', 'business_admin', null),
               ('a7400000-0000-0000-0000-000000000002', 'branch_manager', 'a7300000-0000-0000-0000-0000000000a1'),
               ('a7400000-0000-0000-0000-000000000003', 'branch_manager', 'a7300000-0000-0000-0000-0000000000a3'),
               ('a7400000-0000-0000-0000-000000000004', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid, v integer) on commit drop;
grant all on ids to authenticated;
create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- Admin sets up a service at both active branches and a resource ------------------------------------------
select pg_temp.as_user('a7100000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'both', id, version from public.save_service('a7200000-0000-0000-0000-00000000000a', null,
  'Scaling', 'Treatments', E'Line one\nLine two', 45, 5, 10, 700000, null, true, 'active',
  array['a7300000-0000-0000-0000-0000000000a1', 'a7300000-0000-0000-0000-0000000000a2']::uuid[], array['Chair'], null);
select is((select description from public.services where id = (select id from ids where k = 'both')), E'Line one\nLine two',
  'm1: multi-line descriptions keep their line breaks');
insert into ids select 'chair_x2', id, version from public.save_resource('a7200000-0000-0000-0000-00000000000a', null,
  'a7300000-0000-0000-0000-0000000000a2', 'Chair Two', 'Chair', 1, 'active', null, null);

-- m1: control and invisible characters ------------------------------------------------------------------------
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, E'Esc\x1bape', 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_name', 'm1: ESC in a service name is refused');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, E'Sca​ling', 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_name', 'm1: a zero-width look-alike of an existing name is refused');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, E'Evil ‮gnilacs', 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_name', 'm1: bidi override (U+202E) is refused');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Clean Name', E'Treat﻿ments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_category', 'm1: invisible characters in a category are refused');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Bell Desc', 'Treatments', E'ring\x07', 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_description', 'm1: BEL in a description is refused');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a1', 'Room', E'Ch­air', 1, 'active', null, null)$$,
  'P0001', 'invalid_resource_type', 'm1: soft hyphen in a resource type is refused');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a1', 'Room 9', 'Chair', 1, 'active', E'note\x1b', null)$$,
  'P0001', 'invalid_notes', 'm1: ESC in resource notes is refused');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, repeat('x', 100000), 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'invalid_name', 'nit: oversize input refused before normalisation');
reset role;
select throws_ok($$insert into public.resource_types (tenant_id, name) values ('a7200000-0000-0000-0000-00000000000a', E'Ro‏om')$$,
  '23514', null, 'm1: CHECK constraint refuses invisible characters even for direct writes');
set local role authenticated;

-- M1: only organization-wide holders create labels ----------------------------------------------------------
select pg_temp.as_user('a7100000-0000-0000-0000-000000000002');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Junk 1', 'Junk Category', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)$$,
  'P0001', 'category_unknown', 'M1: a branch manager cannot create a new category');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Junk 2', 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], array['Junk Type'], null)$$,
  'P0001', 'resource_type_unknown', 'M1: a branch manager cannot create a resource type through a service');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a1', 'Junk Room', 'Junk Type', 1, 'active', null, null)$$,
  'P0001', 'resource_type_unknown', 'M1: a branch manager cannot create a resource type through a resource');
insert into ids select 'mgr', id, version from public.save_service('a7200000-0000-0000-0000-00000000000a', null,
  'Polish', 'treatments', null, 30, 0, 0, 50000, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], array['chair'], null);
select ok((select id from ids where k = 'mgr') is not null, 'M1: a branch manager uses existing labels (any case)');

-- m3: D11-3 old-branches half ---------------------------------------------------------------------------------
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', (select id from ids where k = 'both'), 'Scaling', 'Treatments', null, 45, 5, 10, 1, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], array['Chair'], 1)$$,
  'P0001', 'branch_forbidden', 'm3: a manager cannot drop another branch by submitting only their own');

-- m4: cross-tenant ids --------------------------------------------------------------------------------------------
select pg_temp.as_user('a7100000-0000-0000-0000-000000000004');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000b', (select id from ids where k = 'chair_x2'), 'a7300000-0000-0000-0000-0000000000b1', 'Stolen', 'Chair', 1, 'active', null, 1)$$,
  'P0001', 'not_found', 'm4: own tenant + foreign resource id is refused');
select throws_ok($$select public.remove_resource((select id from ids where k = 'chair_x2'), 1)$$,
  'P0001', 'not_found', 'm4: removing another business''s resource is refused');

-- m4 / m7: suspended branches ---------------------------------------------------------------------------------------
select pg_temp.as_user('a7100000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Closed Offer', 'Treatments', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a3']::uuid[], null, null)$$,
  'P0001', 'branch_suspended', 'm7: offering a service at a suspended branch is refused');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a3', 'Closed Room', 'Chair', 1, 'active', null, null)$$,
  'P0001', 'branch_suspended', 'm7: creating a resource in a suspended branch is refused');
-- A branch suspended after the fact: existing offerings/resources can still be edited by the admin.
reset role;
insert into public.resources (tenant_id, branch_id, resource_type_id, name)
select 'a7200000-0000-0000-0000-00000000000a', 'a7300000-0000-0000-0000-0000000000a3', id, 'Old Room'
  from public.resource_types where tenant_id = 'a7200000-0000-0000-0000-00000000000a' and name = 'Chair';
set local role authenticated;
select is((select status from public.save_resource('a7200000-0000-0000-0000-00000000000a',
  (select id from public.resources where name = 'Old Room'), 'a7300000-0000-0000-0000-0000000000a3', 'Old Room', 'Chair', 1, 'maintenance', null, 1)),
  'maintenance', 'm4: the admin can still edit a resource in a suspended branch');
select pg_temp.as_user('a7100000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.resources where tenant_id = 'a7200000-0000-0000-0000-00000000000a'), 0,
  'm4: a manager of a suspended branch sees no resources');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', (select id from public.resources where name = 'Old Room'), 'a7300000-0000-0000-0000-0000000000a3', 'Old Room', 'Chair', 1, 'active', null, 2)$$,
  'P0001', 'forbidden', 'm4: a manager of a suspended branch cannot manage its resources');
select is((select service_branch_ids::text from public.my_catalog_access('a7200000-0000-0000-0000-00000000000a')), '{}',
  'm4: a manager of a suspended branch manages nothing');

-- m5 + nits: audit content, restore, no re-audit ---------------------------------------------------------------------
select pg_temp.as_user('a7100000-0000-0000-0000-000000000001');
select is((select row(r.status, r.version)::text from public.save_service('a7200000-0000-0000-0000-00000000000a', (select id from ids where k = 'both'),
  'Scaling', 'Hygiene', null, 45, 0, 15, 700000, null, true, 'active',
  array['a7300000-0000-0000-0000-0000000000a1', 'a7300000-0000-0000-0000-0000000000a2']::uuid[], array['Chair'], 1) r), '(active,2)',
  'admin edits the service (new category, buffers)');
select is((select metadata->'previous'->>'category' || '|' || (metadata->'previous'->>'buffer_before_minutes') || '|' ||
                  (metadata->'previous'->>'description') || '|' || (metadata->>'category') || '|' || (metadata->>'buffer_after_minutes')
             from public.audit_events where action = 'service.updated' and resource_id = (select id::text from ids where k = 'both')),
  E'Treatments|5|Line one\nLine two|Hygiene|15', 'm5: audit before/after includes category, description and buffers');
select is((select count(*)::int from public.service_categories where tenant_id = 'a7200000-0000-0000-0000-00000000000a' and name = 'Treatments'), 1,
  'a category still in use is kept');
reset role;
create or replace function private.service_reference_count(p_service_id uuid) returns integer
language sql stable set search_path = '' as $$ select 1 $$;
set local role authenticated;
select is(public.remove_service((select id from ids where k = 'mgr'), 1), 'archived', 'referenced service archived');
select is(public.remove_service((select id from ids where k = 'mgr'), 2), 'archived', 'removing it again keeps it archived');
select is((select count(*)::int from public.audit_events where action = 'service.archived' and resource_id = (select id::text from ids where k = 'mgr')), 1,
  'nit: an already-archived service is not audited again');
select is((select status from public.save_resource('a7200000-0000-0000-0000-00000000000a', (select id from ids where k = 'chair_x2'),
  'a7300000-0000-0000-0000-0000000000a2', 'Chair Two', 'Chair', 1, 'retired', null, 1)), 'retired', 'resource retired');
select is((select status from public.save_resource('a7200000-0000-0000-0000-00000000000a', (select id from ids where k = 'chair_x2'),
  'a7300000-0000-0000-0000-0000000000a2', 'Chair Two', 'Chair', 1, 'active', null, 2)), 'active', 'resource brought back');
select is((select array_agg(action order by id) from public.audit_events where resource_id = (select id::text from ids where k = 'chair_x2')),
  array['resource.created', 'resource.retired', 'resource.restored'], 'nit: retired → active is audited as resource.restored');

-- m6: caps also apply when archived/retired rows become live ---------------------------------------------------------
reset role;
insert into public.services (tenant_id, category_id, name, duration_minutes, price_paisa)
select 'a7200000-0000-0000-0000-00000000000a', (select category_id from public.services where id = (select id from ids where k = 'both')),
       'Filler ' || g, 30, 100
  from generate_series(1, 498) g;
insert into public.resources (tenant_id, branch_id, resource_type_id, name)
select 'a7200000-0000-0000-0000-00000000000a', 'a7300000-0000-0000-0000-0000000000a1',
       (select id from public.resource_types where tenant_id = 'a7200000-0000-0000-0000-00000000000a' and name = 'Chair'), 'Filler ' || g
  from generate_series(1, 297) g;
set local role authenticated;
select is((select count(*)::int from public.services where tenant_id = 'a7200000-0000-0000-0000-00000000000a' and status = 'active'), 499,
  'fixture: 499 active services');
select is((select status from public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Archived Spare', 'Hygiene', null, 30, 0, 0, 100, null, true, 'archived',
  array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)), 'archived', 'an archived service can be created at the cap');
select is((select status from public.save_service('a7200000-0000-0000-0000-00000000000a', null, 'Last Active', 'Hygiene', null, 30, 0, 0, 100, null, true, 'active',
  array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, null)), 'active', 'the 500th active service is allowed');
select throws_ok($$select public.save_service('a7200000-0000-0000-0000-00000000000a', s.id, 'Archived Spare', 'Hygiene', null, 30, 0, 0, 100, null, true, 'active', array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, s.version) from public.services s where s.name = 'Archived Spare'$$,
  'P0001', 'service_limit_reached', 'm6: restoring an archived service respects the cap');
-- Resources: 297 fillers + Chair Two + Old Room (maintenance) = 299 live; one more is allowed, then the cap.
select is((select status from public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a1', 'Spare', 'Chair', 1, 'retired', null, null)),
  'retired', 'a retired resource can be created at any time');
select is((select status from public.save_resource('a7200000-0000-0000-0000-00000000000a', null, 'a7300000-0000-0000-0000-0000000000a1', 'Room 300', 'Chair', 1, 'active', null, null)),
  'active', 'the 300th live resource is allowed');
select throws_ok($$select public.save_resource('a7200000-0000-0000-0000-00000000000a', r.id, 'a7300000-0000-0000-0000-0000000000a1', 'Spare', 'Chair', 1, 'active', null, r.version) from public.resources r where r.name = 'Spare'$$,
  'P0001', 'resource_limit_reached', 'm6: un-retiring a resource respects the cap');

-- M1: lockout scenario — orphaned labels do not count and are purged --------------------------------------------------
reset role;
insert into public.service_categories (tenant_id, name)
select 'a7200000-0000-0000-0000-00000000000a', 'Orphan ' || g from generate_series(1, 120) g;
set local role authenticated;
select is((select r.category_id is not null from public.services s, lateral public.save_service('a7200000-0000-0000-0000-00000000000a', s.id, s.name, 'Brand New Category', null, 30, 0, 0, 100, null, true, 'archived',
  array['a7300000-0000-0000-0000-0000000000a1']::uuid[], null, s.version) r where s.name = 'Last Active'), true,
  'M1: 120 orphaned categories do not lock the business out of a new category');
select is((select count(*)::int from public.service_categories where tenant_id = 'a7200000-0000-0000-0000-00000000000a' and name like 'Orphan %'), 0,
  'M1: orphaned categories are purged after the write');

select * from finish();
rollback;
