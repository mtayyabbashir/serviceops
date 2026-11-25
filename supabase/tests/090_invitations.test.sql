-- FEAT-006: invitations (privileges, delegation and escalation denial, business_admin rule, branch scope,
-- cross-tenant, duplicates, token stored as hash only, outbox, resend/revoke, acceptance in one
-- transaction, replay, expiry, MFA). The Auth parts (account creation, session) are covered by
-- tests/e2e/invitations.spec.ts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(76);

-- Fixtures ------------------------------------------------------------------------------------------
-- Business X: admin, branch manager (branch A1), receptionist (A1), "super" (custom organization role with
-- every permission, but not the business_admin role), a member and a suspended member. Business Y: admin.
insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('f1000000-0000-0000-0000-000000000001', 'admin.x@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000002', 'manager.x@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000003', 'recep.x@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000004', 'super.x@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000005', 'admin.y@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000006', 'member.x@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000007', 'paused.x@inv.test', 'authenticated', 'authenticated', now()),
  -- accounts that receive invitations
  ('f1000000-0000-0000-0000-000000000008', 'new.person@inv.test', 'authenticated', 'authenticated', now()),
  ('f1000000-0000-0000-0000-000000000009', 'someone.else@inv.test', 'authenticated', 'authenticated', now());
insert into public.tenants (id, slug, name, industry, status) values
  ('f2000000-0000-0000-0000-00000000000a', 'inv-x', 'Invite X', 'Dental Clinic', 'active'),
  ('f2000000-0000-0000-0000-00000000000b', 'inv-y', 'Invite Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f3000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-00000000000a', 'X One', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000a2', 'f2000000-0000-0000-0000-00000000000a', 'X Two', 'Lahore'),
  ('f3000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-00000000000b', 'Y One', 'Lahore');
insert into public.roles (id, tenant_id, name, scope) values
  ('f5000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-00000000000a', 'Everything', 'organization'),
  ('f5000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'Desk Lead', 'branch'),
  ('f5000000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-00000000000b', 'Y Role', 'branch');
insert into public.role_permissions (role_id, permission_code)
select 'f5000000-0000-0000-0000-000000000001', code from public.permissions;
insert into public.role_permissions (role_id, permission_code) values
  ('f5000000-0000-0000-0000-000000000002', 'appointment.view'), ('f5000000-0000-0000-0000-000000000002', 'role.manage'),
  ('f5000000-0000-0000-0000-000000000003', 'appointment.view');
insert into public.memberships (id, tenant_id, user_id, status) values
  ('f4000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000001', 'active'),
  ('f4000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002', 'active'),
  ('f4000000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000003', 'active'),
  ('f4000000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000004', 'active'),
  ('f4000000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000005', 'active'),
  ('f4000000-0000-0000-0000-000000000006', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000006', 'active'),
  ('f4000000-0000-0000-0000-000000000007', 'f2000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000007', 'suspended');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, coalesce(r.id, x.custom_role::uuid), x.branch_id::uuid
  from (values ('f4000000-0000-0000-0000-000000000001', 'business_admin', null, null),
               ('f4000000-0000-0000-0000-000000000002', 'branch_manager', null, 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000003', 'receptionist', null, 'f3000000-0000-0000-0000-0000000000a1'),
               ('f4000000-0000-0000-0000-000000000004', null, 'f5000000-0000-0000-0000-000000000001', null),
               ('f4000000-0000-0000-0000-000000000005', 'business_admin', null, null),
               ('f4000000-0000-0000-0000-000000000006', 'receptionist', null, 'f3000000-0000-0000-0000-0000000000a2'),
               ('f4000000-0000-0000-0000-000000000007', 'receptionist', null, 'f3000000-0000-0000-0000-0000000000a2')
       ) x(membership_id, role_key, custom_role, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  left join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated, service_role;
create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql as $$ select id from ids where k = p_key $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.role(p_key text) returns uuid language sql as $$
  select id from public.roles where tenant_id is null and key = p_key $$;
grant execute on function pg_temp.role(text) to authenticated, service_role;
-- The raw token of an invitation's newest queued email (postgres only: the payload table is private).
create function pg_temp.token_of(p_invitation uuid) returns text language sql as $$
  select substring(p.variables ->> 'acceptUrl' from '/invite/([A-Za-z0-9_-]{43})$')
    from private.email_payloads p join public.email_messages m on m.id = p.message_id
   where m.related_type = 'invitation' and m.related_id = p_invitation order by m.created_at desc limit 1 $$;
create function pg_temp.hash_of(p_token text) returns text language sql as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;
grant execute on function pg_temp.hash_of(text) to service_role;
create temporary table tokens (k text primary key, token text) on commit drop;
grant select on tokens to service_role;

-- Privileges ------------------------------------------------------------------------------------------
select is(
  (select array_agg(f order by f) from unnest(array['invitation_preview', 'accept_invitation', 'expire_invitations']) f
    where exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname = f
                     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))),
  null::text[], 'token preview, acceptance and expiry are not executable by anon or authenticated');
select ok((select bool_and(has_function_privilege('service_role', p.oid, 'execute')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('invitation_preview', 'accept_invitation', 'expire_invitations')),
  'service_role executes the trusted-server functions');
select is(
  (select array_agg(r || ':' || priv order by 1) from unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete']) priv
    where has_table_privilege(r, 'public.invitations', priv)),
  null::text[], 'no API write privilege on invitations (the RPCs are the only write path)');
select ok(not has_column_privilege('authenticated', 'public.invitations', 'token_hash', 'select')
          and not has_column_privilege('authenticated', 'public.invitations', 'personal_message', 'select'),
  'signed-in users cannot read the token hash or the personal message');
select is((select array_agg(column_name::text) from information_schema.columns
            where table_schema = 'public' and table_name = 'invitations' and column_name ilike '%token%'),
  array['token_hash'], 'the only token column is the hash');

-- Create (admin, organization-wide) ------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'recep_a1', public.create_invitation('f2000000-0000-0000-0000-00000000000a', '  New.Person@INV.test ',
  ' Nadia ', 'Hussain', pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', E'Welcome\nto X', 'http://127.0.0.1:3400', 168);
select is((select row(email::text, first_name, status, send_count, invited_by::text)::text from public.invitations where id = pg_temp.id('recep_a1')),
  '(new.person@inv.test,Nadia,pending,1,f1000000-0000-0000-0000-000000000001)', 'FR-006-01: admin invites; email normalised, name trimmed');
select ok((select expires_at between now() + interval '167 hours' and now() + interval '169 hours' from public.invitations where id = pg_temp.id('recep_a1')),
  'FR-006-01: expiry = now + INVITATION_TTL_HOURS (168)');
select throws_ok($$select token_hash from public.invitations$$, '42501', null, 'the token hash column is not selectable');
reset role;
insert into tokens values ('recep_a1', pg_temp.token_of(pg_temp.id('recep_a1')));
select ok((select token ~ '^[A-Za-z0-9_-]{43}$' from tokens where k = 'recep_a1'), 'the email link carries a 43-character base64url token (256 bits)');
select is((select encode(token_hash, 'hex') from public.invitations where id = pg_temp.id('recep_a1')),
  (select pg_temp.hash_of(token) from tokens where k = 'recep_a1'), 'D6-3: only SHA-256(token) is stored');
select is((select count(*)::int from public.invitations i, tokens t where t.k = 'recep_a1'
            and (i.email::text like '%' || t.token || '%' or coalesce(i.personal_message, '') like '%' || t.token || '%')),
  0, 'the raw token is not stored in the invitations table');
select is((select row(m.type, m.status, m.recipient_email::text, m.tenant_id::text)::text from public.email_messages m where m.related_id = pg_temp.id('recep_a1')),
  '(invitation,queued,new.person@inv.test,f2000000-0000-0000-0000-00000000000a)', 'D6-4: invitation email enqueued in the same transaction');
select is((select p.variables - 'acceptUrl' - 'expiresAt' from private.email_payloads p join public.email_messages m on m.id = p.message_id
            where m.related_id = pg_temp.id('recep_a1')),
  jsonb_build_object('roleName', 'Receptionist · X One', 'inviterName', 'Your administrator', 'businessName', 'Invite X',
                     'personalMessage', E'Welcome\nto X', 'recipientFirstName', 'Nadia'),
  'email variables: business, role with branch, inviter fallback, message, first name');
select is((select count(*)::int from public.audit_events where action = 'invitation.created' and resource_id = pg_temp.id('recep_a1')::text
            and actor_user_id = 'f1000000-0000-0000-0000-000000000001' and tenant_id = 'f2000000-0000-0000-0000-00000000000a'),
  1, 'invitation.created audited with actor and tenant');

select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'NEW.person@inv.test', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'invitation_pending', 'one pending invitation per business and email (case-insensitive)');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'member.x@inv.test', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'already_member', 'active members cannot be invited');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'paused.x@inv.test', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'member_inactive', 'D6-8: suspended members are reactivated, not re-invited');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'not-an-email', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'invalid_email', 'invalid email refused');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'ctl@inv.test', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', E'bad\x07bell', 'http://127.0.0.1:3400')$$,
  'P0001', 'invalid_message', 'control characters in the message refused');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'link@inv.test', null, null,
  pg_temp.role('cashier'), 'f3000000-0000-0000-0000-0000000000a2', null, 'https://evil.example/open?u=')$$,
  'P0001', 'invalid_input', 'the link origin must be a bare origin (no path or query)');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'nob@inv.test', null, null,
  pg_temp.role('cashier'), null, null, 'http://127.0.0.1:3400')$$,
  'P0001', 'branch_required', 'branch roles need a branch');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'orgb@inv.test', null, null,
  pg_temp.role('business_admin'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'invalid_branch', 'organization roles take no branch');
insert into ids select 'admin_inv', public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'owner2@inv.test', 'Second', 'Owner',
  pg_temp.role('business_admin'), null, null, 'http://127.0.0.1:3400');
select ok(pg_temp.id('admin_inv') is not null, 'a Business Admin may invite another Business Admin');
insert into ids select 'recep_a2', public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'a2.person@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400');

-- Cross-tenant -----------------------------------------------------------------------------------------
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'xr@inv.test', null, null,
  'f5000000-0000-0000-0000-000000000003', 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'invalid_role', 'a role of another business cannot be used');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'xb@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000b1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'invalid_branch', 'a branch of another business cannot be used');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000005');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'yx@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'forbidden', 'cross-tenant: the admin of Y cannot invite into X');
select is((select count(*)::int from public.invitations where tenant_id = 'f2000000-0000-0000-0000-00000000000a'), 0,
  'cross-tenant: the admin of Y sees no invitations of X (RLS)');
select is((select count(*)::int from public.list_invitations('f2000000-0000-0000-0000-00000000000a')), 0,
  'cross-tenant: list_invitations returns nothing for another business');

-- No permission -----------------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'r@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'forbidden', 'a receptionist (no user.invite) cannot invite');
select is((select count(*)::int from public.invitations), 0, 'a receptionist sees no invitations');
select is((select count(*)::int from public.invitable_roles('f2000000-0000-0000-0000-00000000000a')), 0, 'a receptionist gets no invitable roles');

-- Branch manager: own branch only, roles within own permissions (D6-1) -------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
insert into ids select 'bm_recep', public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'bm.invitee@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400');
select ok(pg_temp.id('bm_recep') is not null, 'D6-1: a Branch Manager invites a receptionist to their own branch');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'bm2@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'branch_not_covered', 'D6-1: not to a branch they do not manage');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'bm3@inv.test', null, null,
  pg_temp.role('business_admin'), null, null, 'http://127.0.0.1:3400')$$,
  'P0001', 'role_not_delegable', 'escalation: a Branch Manager cannot invite a Business Admin');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'bm4@inv.test', null, null,
  'f5000000-0000-0000-0000-000000000002', 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'role_not_delegable', 'escalation: not a branch role containing a permission they lack (role.manage)');
select is((select array_agg(distinct coalesce(branch_id::text, 'org')) from public.invitable_roles('f2000000-0000-0000-0000-00000000000a')),
  array['f3000000-0000-0000-0000-0000000000a1'], 'invitable_roles offers a Branch Manager only their branch');
select ok(not exists (select 1 from public.invitable_roles('f2000000-0000-0000-0000-00000000000a') where role_id in (pg_temp.role('business_admin'), 'f5000000-0000-0000-0000-000000000002')),
  'invitable_roles hides roles they may not delegate');
select is((select array_agg(email order by email) from public.list_invitations('f2000000-0000-0000-0000-00000000000a')),
  array['bm.invitee@inv.test', 'new.person@inv.test'], 'branch scope: a Branch Manager lists only invitations for their branch');
select is((select count(*)::int from public.invitations), 2, 'branch scope: RLS shows the same two rows');

-- business_admin only by a Business Admin, even with every permission ---------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'ba@inv.test', null, null,
  pg_temp.role('business_admin'), null, null, 'http://127.0.0.1:3400')$$,
  'P0001', 'role_not_delegable', 'business_admin can be delegated only by a Business Admin');
insert into ids select 'super_bm', public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'super.bm@inv.test', null, null,
  pg_temp.role('branch_manager'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400');
select ok(pg_temp.id('super_bm') is not null, 'the same person can delegate other roles they fully hold');

-- MFA / D-07: user.invite is high-privilege ---------------------------------------------------------------
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'mfa@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'P0001', 'forbidden', 'D-07: inviting needs a two-step-verified (aal2) session while admin MFA is required');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001', 'aal2');
select lives_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'mfa@inv.test', null, null,
  pg_temp.role('receptionist'), 'f3000000-0000-0000-0000-0000000000a1', null, 'http://127.0.0.1:3400')$$,
  'D-07: allowed with aal2');
reset role;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

-- Resend ------------------------------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.resend_invitation(pg_temp.id('recep_a1'), 'http://127.0.0.1:3400')$$,
  'P0001', 'resend_too_soon', 'resend at most once per 10 minutes');
reset role;
update public.invitations set last_sent_at = now() - interval '11 minutes' where id = pg_temp.id('recep_a1');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$select public.resend_invitation(pg_temp.id('recep_a1'), 'http://127.0.0.1:3400')$$, 'resend after 10 minutes');
reset role;
insert into tokens values ('recep_a1_v2', pg_temp.token_of(pg_temp.id('recep_a1')));
select is((select row(send_count, encode(token_hash, 'hex') = (select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'))::text
             from public.invitations where id = pg_temp.id('recep_a1')),
  '(2,t)', 'resend rotates the token and counts the send');
select is((select array_agg(status || ':' || coalesce(last_error, '') order by created_at) from public.email_messages where related_id = pg_temp.id('recep_a1')),
  array['failed:invitation_resent', 'queued:'], 'the unsent email with the old token is cancelled; a new one is queued');
update public.invitations set send_count = 5, last_sent_at = now() - interval '1 hour' where id = pg_temp.id('recep_a2');
insert into tokens values ('recep_a2', pg_temp.token_of(pg_temp.id('recep_a2')));
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.resend_invitation(pg_temp.id('recep_a2'), 'http://127.0.0.1:3400')$$,
  'P0001', 'resend_limit', 'at most 5 sends per invitation');

-- Revoke ------------------------------------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.revoke_invitation(pg_temp.id('recep_a2'))$$,
  'P0001', 'forbidden', 'a Branch Manager cannot revoke an invitation for another branch');
select pg_temp.as_user('f1000000-0000-0000-0000-000000000001');
select lives_ok($$select public.revoke_invitation(pg_temp.id('recep_a2'))$$, 'the admin revokes');
select throws_ok($$select public.revoke_invitation(pg_temp.id('recep_a2'))$$,
  'P0001', 'invitation_not_pending', 'revoking twice is refused');
reset role;
-- new.person already has an account with a password (e.g. member of another business).
update auth.users set encrypted_password = extensions.crypt('local-only', extensions.gen_salt('bf'))
 where id = 'f1000000-0000-0000-0000-000000000008';

-- Acceptance (trusted server, service_role) ---------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
select is((select row(state, tenant_name, role_name, branch_name, email, account_state)::text
             from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'))),
  '(pending,"Invite X",Receptionist,"X One",new.person@inv.test,existing)', 'preview shows the invitation for the current token');
select is((select state from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'recep_a1'))),
  'invalid', 'the token replaced by a resend no longer works');
select is((select row(state, tenant_name, email)::text from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'recep_a2'))),
  '(revoked,,)', 'a revoked invitation shows only its state (no details)');
select is((select result from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'recep_a2'), 'f1000000-0000-0000-0000-000000000008')),
  'revoked', 'a revoked invitation cannot be accepted');
select is((select result from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'), 'f1000000-0000-0000-0000-000000000009')),
  'email_mismatch', 'an account with a different email cannot accept');
select is((select status from public.invitations where id = pg_temp.id('recep_a1')), 'pending', 'a refused acceptance leaves the invitation pending');
select is((select row(result, tenant_slug)::text from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'), 'f1000000-0000-0000-0000-000000000008')),
  '(accepted,inv-x)', 'the invited account accepts');
reset role;
select is((select array_agg(row(m.status, r.key, mr.branch_id, mr.assigned_by, m.invitation_id = pg_temp.id('recep_a1'))::text)
             from public.memberships m join public.membership_roles mr on mr.membership_id = m.id join public.roles r on r.id = mr.role_id
            where m.user_id = 'f1000000-0000-0000-0000-000000000008'),
  array['(active,receptionist,f3000000-0000-0000-0000-0000000000a1,f1000000-0000-0000-0000-000000000001,t)'],
  'acceptance creates exactly one membership with exactly the invited role and branch');
select is((select row(status, accepted_by::text, membership_id is not null)::text from public.invitations where id = pg_temp.id('recep_a1')),
  '(accepted,f1000000-0000-0000-0000-000000000008,t)', 'the invitation is marked accepted');
select is((select row(first_name, last_name)::text from public.profiles where id = 'f1000000-0000-0000-0000-000000000008'),
  '(Nadia,Hussain)', 'empty profile names are filled from the invitation');
select is((select array_agg(action || ':' || outcome order by id) from public.audit_events where resource_id = pg_temp.id('recep_a1')::text and action like 'invitation.accept%'),
  array['invitation.accept_denied:denied', 'invitation.accepted:success'], 'refused and successful acceptances are audited');
set local role service_role;
select is((select result from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'), 'f1000000-0000-0000-0000-000000000008')),
  'used', 'replaying an accepted token fails');
select is((select state from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'recep_a1_v2'))),
  'accepted', 'an accepted invitation shows only its state');
select is((select result from public.accept_invitation(repeat('0', 64), 'f1000000-0000-0000-0000-000000000008')),
  'invalid', 'an unknown token is invalid');
select is((select result from public.accept_invitation('not-a-hash', 'f1000000-0000-0000-0000-000000000008')),
  'invalid', 'a malformed hash is invalid');
reset role;

-- New-account preview, inviter removed, expiry ------------------------------------------------------------------
insert into tokens values ('bm_recep', pg_temp.token_of(pg_temp.id('bm_recep')));
set local role service_role;
select is((select account_state from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'bm_recep'))),
  'none', 'no account for the address: account_state none (the server creates it)');
reset role;
insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('f1000000-0000-0000-0000-000000000010', 'bm.invitee@inv.test', 'authenticated', 'authenticated', now());
set local role service_role;
select is((select account_state from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'bm_recep'))),
  'needs_setup', 'an account without password or authenticator (earlier attempt) gets a one-time session, not a sign-in prompt');
reset role;
update public.memberships set status = 'deactivated' where id = 'f4000000-0000-0000-0000-000000000002';
set local role service_role;
select is((select result from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'bm_recep'), 'f1000000-0000-0000-0000-000000000010')),
  'unavailable', 'D6-9: invitations of an inviter who is no longer an active member cannot be accepted');
reset role;
update public.memberships set status = 'active' where id = 'f4000000-0000-0000-0000-000000000002';
update public.invitations set expires_at = now() - interval '1 minute' where id = pg_temp.id('bm_recep');
set local role service_role;
select is((select state from public.invitation_preview((select pg_temp.hash_of(token) from tokens where k = 'bm_recep'))),
  'expired', 'a pending invitation past its expiry previews as expired');
select is((select result from public.accept_invitation((select pg_temp.hash_of(token) from tokens where k = 'bm_recep'), 'f1000000-0000-0000-0000-000000000010')),
  'expired', 'an expired invitation cannot be accepted');
reset role;
select is((select status from public.invitations where id = pg_temp.id('bm_recep')), 'expired', 'acceptance marks it expired');
update public.invitations set expires_at = now() - interval '1 minute' where id = pg_temp.id('super_bm');
set local role service_role;
select ok((select public.expire_invitations() >= 1), 'the expiry job marks pending invitations past expiry');
reset role;
select is((select status from public.invitations where id = pg_temp.id('super_bm')), 'expired', 'the job marked the invitation expired');
select ok(not exists (select 1 from private.email_payloads p join public.email_messages m on m.id = p.message_id
                       where m.related_id in (pg_temp.id('super_bm'), pg_temp.id('bm_recep'), pg_temp.id('recep_a2'))),
  'no token remains in the outbox for expired or revoked invitations');

-- Re-invite after expiry is allowed ---------------------------------------------------------------------------
select pg_temp.as_user('f1000000-0000-0000-0000-000000000004');
set local role authenticated;
select lives_ok($$select public.create_invitation('f2000000-0000-0000-0000-00000000000a', 'super.bm@inv.test', null, null,
  pg_temp.role('branch_manager'), 'f3000000-0000-0000-0000-0000000000a2', null, 'http://127.0.0.1:3400')$$,
  're-inviting after expiry is allowed');
reset role;

select * from finish();
rollback;
