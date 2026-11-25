-- FEAT-004 Stage 8 review: name normalisation (m1), role visibility (m4), counts (m3), grantable set (m8),
-- refusal auditing path (m2), rate limit, cross-tenant/non-manager status changes, aal1 with a factor (m9).
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email, aud, role) values
  ('e1000000-0000-0000-0000-000000000001', 'admin.h@test.local', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000002', 'recep.h@test.local', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000003', 'mfa.admin.h@test.local', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('e5000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000003', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('e2000000-0000-0000-0000-00000000000a', 'hardening-h', 'Hardening H', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('e3000000-0000-0000-0000-0000000000a1', 'e2000000-0000-0000-0000-00000000000a', 'H One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('e4000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000001'),
  ('e4000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000002'),
  ('e4000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000003');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('e4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('e4000000-0000-0000-0000-000000000002', 'receptionist', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000003', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
delete from private.rate_limits;

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;
create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
set local role authenticated;

-- m1: name normalisation -----------------------------------------------------------------------------
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, E'Business Admin\t', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'invalid_name', 'm1: control characters (tab) are refused');
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, E'Business Admin', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'role_name_reserved', 'm1: a no-break space does not get around reserved names');
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, E'Business Admin​', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'invalid_name', 'm1: zero-width characters are refused');
insert into ids select 'front', id from public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, E'Front   Desk　Lead', null, 'branch', 'full', array['appointment.view'], null);
select is((select name from public.roles where id = (select id from ids where k = 'front')), 'Front Desk Lead', 'm1: whitespace is collapsed when saving');
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, E'front desk lead', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'role_name_taken', 'm1: uniqueness compares normalised names');

-- m8: grantable set ------------------------------------------------------------------------------------
select ok((select count(*) from public.my_grantable_permissions('e2000000-0000-0000-0000-00000000000a')) = (select count(*) from public.permissions),
  'm8: an organization-wide admin may grant every catalogue permission');

-- m3: counts include every assignment row (same rule as the archive guard) -----------------------------
reset role;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select 'e2000000-0000-0000-0000-00000000000a', 'e4000000-0000-0000-0000-000000000002', id, 'e3000000-0000-0000-0000-0000000000a1' from ids where k = 'front';
update public.memberships set status = 'deactivated' where id = 'e4000000-0000-0000-0000-000000000002';
set local role authenticated;
select is((select assigned from public.role_assignment_counts('e2000000-0000-0000-0000-00000000000a') where role_id = (select id from ids where k = 'front')),
  1, 'm3: an assignment of a deactivated member still counts (it blocks archiving)');
select throws_ok($$select public.set_custom_role_status((select id from ids where k = 'front'), 'archived', 1)$$,
  'P0001', 'role_in_use', 'm3: consistent with the archive guard');
reset role;
update public.memberships set status = 'active' where id = 'e4000000-0000-0000-0000-000000000002';
set local role authenticated;

-- m4: visibility of custom roles ------------------------------------------------------------------------
insert into ids select 'hidden', id from public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, 'Finance Lead', null, 'organization', 'full', array['finance.view'], null);
select pg_temp.as_user('e1000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.roles where id = (select id from ids where k = 'hidden')), 0,
  'm4: a receptionist cannot read custom roles they do not hold');
select is((select count(*)::int from public.role_permissions where role_id = (select id from ids where k = 'hidden')), 0,
  'm4: ... nor their permissions');
select is((select count(*)::int from public.roles where id = (select id from ids where k = 'front')), 1,
  'm4: people still see their own roles');
select is((select count(*)::int from public.roles where tenant_id is null), 6, 'm4: built-in roles stay visible to everyone');
select is((select count(*)::int from public.role_assignment_counts('e2000000-0000-0000-0000-00000000000a')), 0, 'counts are empty without role.view');
select is((select count(*)::int from public.my_grantable_permissions('e2000000-0000-0000-0000-00000000000a')), 0, 'm8: grantable set is empty for non-managers');
select throws_ok($$select public.set_custom_role_status((select id from ids where k = 'front'), 'archived', 1)$$,
  'P0001', 'forbidden', 'm9: a same-business non-manager cannot archive');

-- m9: MFA-enrolled admin at aal1 (mfa_satisfied, independent of D-07) -----------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003', 'aal1');
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, 'Needs Second Step', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'forbidden', 'm9: an admin with an authenticator must pass the second step first');

-- Rate limit: 60 role writes per user per hour ----------------------------------------------------------
reset role;
insert into private.rate_limits (key, window_start, count)
values ('role.write:e1000000-0000-0000-0000-000000000001', to_timestamp(floor(extract(epoch from now()) / 3600) * 3600), 60)
on conflict (key, window_start) do update set count = 60;
set local role authenticated;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.save_custom_role('e2000000-0000-0000-0000-00000000000a', null, 'One More', null, 'branch', 'full', array['appointment.view'], null)$$,
  'P0001', 'rate_limited', 'rate limit: the 61st role write in an hour is refused');

-- m2: server code can record access.* denials, but nothing else outside auth.* --------------------------
reset role;
set local role service_role;
select lives_ok($$select public.record_audit_event('access.role_change.denied', 'denied', 'e1000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-00000000000a', '{"reason":"permission_not_delegable"}')$$,
  'm2: server code records a denied role change');
select throws_ok($$select public.record_audit_event('role.created', 'success')$$, '22023', null,
  'm2: role.* success events cannot be forged through the server audit function');
select throws_ok($$select public.record_audit_event('access.role_change', 'success')$$, '22023', null,
  'm2: access.* events are limited to denials');

select * from finish();
rollback;
