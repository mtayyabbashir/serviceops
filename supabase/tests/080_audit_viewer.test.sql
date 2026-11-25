-- FEAT-009: Activity & audit viewer. Tenant isolation, audit.view only, D-07 (aal2) for this
-- high-privilege permission, MFA satisfaction, filters and keyset paging, actor-name RPC limited to the
-- tenant's members, and the export (permission, audit entry in the same transaction, rate limit).
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

insert into auth.users (id, email, aud, role) values
  ('f1000000-0000-0000-0000-000000000001', 'admin.a@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000002', 'recep.a@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000003', 'mfa.a@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000004', 'former.a@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000005', 'admin.b@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000006', 'only.b@audit.local', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000007', 'platform@audit.local', 'authenticated', 'authenticated');
insert into public.platform_admins (user_id) values ('f1000000-0000-0000-0000-000000000007');
update public.profiles set first_name = 'Alia', last_name = 'Admin' where id = 'f1000000-0000-0000-0000-000000000001';
update public.profiles set first_name = 'Faris', last_name = 'Former' where id = 'f1000000-0000-0000-0000-000000000004';
update public.profiles set first_name = 'Omar', last_name = 'Outsider' where id = 'f1000000-0000-0000-0000-000000000006';
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('f5000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000003', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('f2000000-0000-0000-0000-00000000000a', 'audit-a', 'Audit A', 'Dental Clinic', 'active'),
  ('f2000000-0000-0000-0000-00000000000b', 'audit-b', 'Audit B', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f3000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', 'A One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id, status) values
  ('f4000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000001', 'active'),
  ('f4000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002', 'active'),
  ('f4000000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000003', 'active'),
  ('f4000000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000004', 'deactivated'),
  ('f4000000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000005', 'active'),
  ('f4000000-0000-0000-0000-000000000006', 'f2000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000006', 'active');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('f4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('f4000000-0000-0000-0000-000000000002', 'receptionist', 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000003', 'business_admin', null),
               ('f4000000-0000-0000-0000-000000000005', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
delete from private.rate_limits;

-- Tenant A: 5 events; tenant B: 2 events; one platform-level event (no tenant).
select private.log_audit_event('role.created', 'f2000000-0000-0000-0000-00000000000a', 'role', 'role-a-1', 'success', '{"name":"Lead"}', null, 'user', 'f1000000-0000-0000-0000-000000000001');
select private.log_audit_event('role.updated', 'f2000000-0000-0000-0000-00000000000a', 'role', 'role-a-1', 'success', '{"name":"Lead"}', null, 'user', 'f1000000-0000-0000-0000-000000000004');
select private.log_audit_event('access.role_change.denied', 'f2000000-0000-0000-0000-00000000000a', 'access', null, 'denied', '{"reason":"forbidden"}', null, 'user', 'f1000000-0000-0000-0000-000000000002');
select private.log_audit_event('role.archived', 'f2000000-0000-0000-0000-00000000000a', 'role', 'role-a-2', 'success', '{}', null, 'system');
select private.log_audit_event('auth.login', 'f2000000-0000-0000-0000-00000000000a', 'auth', null, 'failure', '{"reason":"invalid_credentials"}', null, 'user', 'f1000000-0000-0000-0000-000000000001');
select private.log_audit_event('role.created', 'f2000000-0000-0000-0000-00000000000b', 'role', 'role-b-1', 'success', '{"name":"Secret B role"}', null, 'user', 'f1000000-0000-0000-0000-000000000006');
select private.log_audit_event('role.updated', 'f2000000-0000-0000-0000-00000000000b', 'role', 'role-b-1', 'success', '{}', null, 'user', 'f1000000-0000-0000-0000-000000000005');
select private.log_audit_event('system.seeded', null, 'database', 'x', 'success', '{}', null, 'system');

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.n(p_tenant uuid) returns integer language sql as $$
  select count(*)::integer from public.audit_events_search(p_tenant, p_limit => 1000);
$$;
grant execute on function pg_temp.n(uuid) to authenticated;
create temporary table k (name text primary key, id bigint) on commit drop;
grant all on k to authenticated;

-- Read access ------------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 5, 'audit.view holder sees every event of their tenant');
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000b'), 0, 'cross-tenant: nothing from a tenant they are not a member of');
select is((select count(*)::int from public.audit_events where tenant_id is null), 0, 'tenant admins do not see platform-level events');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_limit => 1000)
            where action = 'role.created' and resource_id = 'role-b-1'), 0, 'no row of another tenant leaks into the list');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 0, 'deny: a receptionist (no audit.view) sees nothing');
select is((select count(*)::int from public.audit_events), 0, 'deny: ... also not by reading the table directly');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000003', 'aal1');
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 0, 'MFA-enrolled admin at aal1 sees nothing until the second step');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003', 'aal2');
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 5, '... and everything at aal2');

-- D-07: audit.view is high-privilege ---------------------------------------------------------------
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
select ok((select is_high_privilege from public.permissions where code = 'audit.view'), 'audit.view is a high-privilege permission');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 0, 'D-07: an aal1 session gets no audit events');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a')), 0, 'D-07: ... and no actor names');
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden', 'D-07: ... and cannot export');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');
select is(pg_temp.n('f2000000-0000-0000-0000-00000000000a'), 5, 'D-07: an aal2 session sees the log');
reset role;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;

-- Filters and paging ---------------------------------------------------------------------------------
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_outcome => 'denied')), 1, 'filter: outcome');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_action_prefixes => array['role.'])), 3, 'filter: category prefix');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_action_prefixes => array['auth.', 'access.'])), 2, 'filter: several categories');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_actor_type => 'system')), 1, 'filter: system actor');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_actor_user_id => 'f1000000-0000-0000-0000-000000000001')), 2, 'filter: one person');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_query => 'ROLE-A-2')), 1, 'search: resource id, case-insensitive');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_query => '%')), 0, 'search: % is a literal character, not a wildcard');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_query => 'zzz', p_query_actions => array['auth.login'])), 1, 'search: action codes whose label matched');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a',
            p_from => (now() at time zone 'Asia/Karachi')::date, p_to => (now() at time zone 'Asia/Karachi')::date)), 5, 'filter: today in Asia/Karachi includes the events');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a',
            p_to => (now() at time zone 'Asia/Karachi')::date - 1)), 0, 'filter: up to yesterday excludes them');
insert into k select 'second', id from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_limit => 2) offset 1;
select is((select array_agg(s.action order by s.id desc) from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_before_id => (select id from k), p_limit => 2) s),
  array['access.role_change.denied', 'role.updated'], 'keyset: the page before an id continues newest-first');
select is((select array_agg(s.action) from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_after_id => (select id from k), p_limit => 5) s),
  array['auth.login'], 'keyset: the page after an id goes back towards the newest');
select throws_ok($$select * from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_action_prefixes => array['role%'])$$, 'P0001', 'invalid_filter', 'invalid category prefix is refused');
select throws_ok($$select * from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_outcome => 'maybe')$$, 'P0001', 'invalid_filter', 'invalid outcome is refused');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_action_prefixes => array['rol_.'])), 0, 'review m3: `_` in a prefix is literal, not a LIKE wildcard');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_after_id => (select id from k), p_before_id => null, p_limit => 1)), 1, 'review m1: the ascending branch still honours the limit');

-- Actor names ------------------------------------------------------------------------------------
select is((select array_agg(display_name order by display_name) from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a',
            array['f1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000004']::uuid[])),
  array['Alia Admin', 'Faris Former'], 'names: current and former members of the tenant');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a', array['f1000000-0000-0000-0000-000000000006']::uuid[])), 0,
  'names: a user of another tenant is never named');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000b')), 0, 'names: nothing for a tenant the caller cannot audit');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a')), 0, 'names: nothing without audit.view');

-- Review nits: a platform admin who is not a member, and an MFA-enrolled member at aal1 ---------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000007', 'aal2');
select is((select count(*)::int from public.audit_events_search('f2000000-0000-0000-0000-00000000000a', p_limit => 1000) where action not like 'platform.%'), 0,
  'platform admin (non-member): no business events of the tenant through the list RPC');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a')), 0, 'platform admin (non-member): no actor names');
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden', 'platform admin (non-member): cannot export');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003', 'aal1');
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden', 'MFA-enrolled admin at aal1 cannot export');
select is((select count(*)::int from public.audit_actor_names('f2000000-0000-0000-0000-00000000000a')), 0, 'MFA-enrolled admin at aal1 gets no names');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');

-- Export -----------------------------------------------------------------------------------------
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden', 'export: refused without audit.view');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000b')$$, 'P0001', 'forbidden', 'export: refused for another tenant');
select is(jsonb_array_length(public.export_audit_events('f2000000-0000-0000-0000-00000000000a')), 5, 'export: every event of the tenant');
select is((select e->>'actor_name' from jsonb_array_elements(public.export_audit_events('f2000000-0000-0000-0000-00000000000a', p_outcome => 'success')) e
            where e->>'action' = 'role.updated'), 'Faris Former', 'export: actor names included (former member)');
reset role;
select is((select count(*)::int from public.audit_events where action = 'audit.exported' and tenant_id = 'f2000000-0000-0000-0000-00000000000a'
            and actor_user_id = 'f1000000-0000-0000-0000-000000000001'), 2, 'export: each export records audit.exported for the tenant and actor');
select is((select metadata->'row_count' from public.audit_events where action = 'audit.exported' order by id desc limit 1), '4'::jsonb,
  'export: the audit entry records the row count');
select is((select metadata->'filters'->>'outcome' from public.audit_events where action = 'audit.exported' order by id desc limit 1), 'success',
  'export: ... and the filters used');
set local role authenticated;
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.export_audit_events('f2000000-0000-0000-0000-00000000000a', p_query => 'role-a-secret-text')), 0, 'export with a search');
reset role;
select ok((select not (metadata->'filters' ? 'query') and (metadata->'filters'->>'query_length')::int = 18
             from public.audit_events where action = 'audit.exported' order by id desc limit 1),
  'review nit: the export audit entry stores the search length, not the raw search text');
select is((select count(*)::int from public.audit_events where action = 'audit.exported' and tenant_id = 'f2000000-0000-0000-0000-00000000000b'), 0,
  'export: refused attempts export nothing and record no export');
set local role authenticated;
select public.export_audit_events('f2000000-0000-0000-0000-00000000000a') from generate_series(1, 7);
select throws_ok($$select public.export_audit_events('f2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'rate_limited', 'export: at most 10 per hour per person');
reset role;
select is((select count(*)::int from public.audit_events where action = 'audit.exported'), 10, 'export: the refused 11th export is not recorded as an export');

-- Grants -----------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.export_audit_events(uuid, date, date, text[], text, text, uuid, text, text[])', 'execute')
          and not has_function_privilege('anon', 'public.audit_actor_names(uuid, uuid[])', 'execute'), 'anon cannot call the audit RPCs');

select * from finish();
rollback;
