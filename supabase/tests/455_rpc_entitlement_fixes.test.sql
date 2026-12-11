-- SEC-DB-01 per-RPC review fixes: invitation budget and audit only for the business's own
-- callers, portal switch needs org-wide settings.manage, no staff self-linking, member status
-- rate limit, saas_request_change refuses outsiders, demo accounts only for synthetic businesses.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('a4550000-0000-0000-0000-0000000000a1', 'admin@ref.invalid', 'authenticated', 'authenticated', now()),
  ('a4550000-0000-0000-0000-0000000000a2', 'recep@ref.invalid', 'authenticated', 'authenticated', now()),
  ('a4550000-0000-0000-0000-0000000000a3', 'outsider@ref.invalid', 'authenticated', 'authenticated', now());
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  ('a4550000-0000-0000-0000-0000000000f1', 'a4550000-0000-0000-0000-0000000000a1', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP'),
  ('a4550000-0000-0000-0000-0000000000f2', 'a4550000-0000-0000-0000-0000000000a2', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP'),
  ('a4550000-0000-0000-0000-0000000000f3', 'a4550000-0000-0000-0000-0000000000a3', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('a4550000-0000-0000-0000-00000000000a', 'ref-a', 'REF A', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a4550000-0000-0000-0000-0000000000e1', 'a4550000-0000-0000-0000-00000000000a', 'Main', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a4550000-0000-0000-0000-0000000000b1', 'a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000a1'),
  ('a4550000-0000-0000-0000-0000000000b2', 'a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000a2');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select 'a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000b1', id, null
    from public.roles where tenant_id is null and key = 'business_admin';
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select 'a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000b2', id, 'a4550000-0000-0000-0000-0000000000e1'
    from public.roles where tenant_id is null and key = 'receptionist';
-- The receptionist's own login asks to be linked to a customer record carrying their email.
insert into public.customers (id, tenant_id, full_name, phone_e164, email) values
  ('a4550000-0000-0000-0000-0000000000d1', 'a4550000-0000-0000-0000-00000000000a', 'Victim Customer', '+923001234551', 'recep@ref.invalid');
insert into public.portal_link_requests (id, tenant_id, user_id, name, phone, email) values
  ('a4550000-0000-0000-0000-0000000000c1', 'a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000a2',
   'Victim Customer', '+923001234551', 'recep@ref.invalid');

set local role authenticated;

-- 1. Outsiders: refused, no budget spent, nothing written to the business's audit trail.
select set_config('request.jwt.claims', json_build_object('sub', 'a4550000-0000-0000-0000-0000000000a3', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select result from public.create_invitation('a4550000-0000-0000-0000-00000000000a', 'new1@ref.invalid', null, null,
  (select id from public.roles where tenant_id is null and key = 'receptionist'), 'a4550000-0000-0000-0000-0000000000e1', null)),
  'forbidden', 'an outsider cannot invite');
select throws_ok($$select public.saas_request_change('ref-a', 'starter', 'monthly', 1)$$, '42501', 'forbidden',
  'an outsider cannot request a plan change (refused before any tenant row lock)');
reset role;
select is((select count(*)::int from private.rate_limits where key = 'invite.tenant:a4550000-0000-0000-0000-00000000000a'), 0,
  'an outsider does not spend the business''s daily invitation budget');
select is((select count(*)::int from public.audit_events where tenant_id = 'a4550000-0000-0000-0000-00000000000a'
  and actor_user_id = 'a4550000-0000-0000-0000-0000000000a3'), 0, 'an outsider writes no audit rows into the business');
set local role authenticated;

-- 2. A member without user.invite: refused and audited.
select set_config('request.jwt.claims', json_build_object('sub', 'a4550000-0000-0000-0000-0000000000a2', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select result from public.create_invitation('a4550000-0000-0000-0000-00000000000a', 'new2@ref.invalid', null, null,
  (select id from public.roles where tenant_id is null and key = 'receptionist'), 'a4550000-0000-0000-0000-0000000000e1', null)),
  'forbidden', 'a receptionist cannot invite');
-- 3. A branch-scoped customer.update grant cannot switch the business-wide portal.
select throws_ok($$select public.portal_admin('a4550000-0000-0000-0000-00000000000a', '{"op":"settings","enabled":true}')$$,
  '42501', 'forbidden', 'a receptionist cannot switch the customer portal on or off');
reset role;
select is((select count(*)::int from public.audit_events where tenant_id = 'a4550000-0000-0000-0000-00000000000a'
  and actor_user_id = 'a4550000-0000-0000-0000-0000000000a2' and action = 'invitation.create_denied' and outcome = 'denied'), 1,
  'a member''s refused invitation is audited');
set local role authenticated;

-- 4. The admin: invites (and only then spends the business budget) and switches the portal.
select set_config('request.jwt.claims', json_build_object('sub', 'a4550000-0000-0000-0000-0000000000a1', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select result from public.create_invitation('a4550000-0000-0000-0000-00000000000a', 'new3@ref.invalid', null, null,
  (select id from public.roles where tenant_id is null and key = 'receptionist'), 'a4550000-0000-0000-0000-0000000000e1', null)),
  'created', 'the admin can invite');
select lives_ok($$select public.portal_admin('a4550000-0000-0000-0000-00000000000a', '{"op":"settings","enabled":true}')$$,
  'the admin can switch the customer portal');
-- 5. No staff login is linked to a customer record through the review queue.
select throws_ok($$select public.portal_admin('a4550000-0000-0000-0000-00000000000a', jsonb_build_object('op','approve',
  'requestId','a4550000-0000-0000-0000-0000000000c1','customerId','a4550000-0000-0000-0000-0000000000d1','verified','true'))$$,
  'P0001', 'staff_account', 'a link request from a staff member''s login is refused');
-- 6. Member status changes are rate limited per caller (60 an hour; stale versions still count).
select is((select count(*)::int from generate_series(1, 60) g
  where public.change_member_status('a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000b2', -1,
    'suspended', 'Rate limit test') = 'conflict'), 60, 'sixty status attempts in an hour are answered');
select is(public.change_member_status('a4550000-0000-0000-0000-00000000000a', 'a4550000-0000-0000-0000-0000000000b2', -1,
  'suspended', 'Rate limit test'), 'rate_limited', 'the sixty-first is rate limited');
reset role;
select is((select count(*)::int from private.rate_limits where key = 'invite.tenant:a4550000-0000-0000-0000-00000000000a'), 1,
  'the admin''s invitation spends the business budget');

select * from finish();
rollback;
