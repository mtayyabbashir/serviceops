-- FEAT-006 Stage 8 hardening: stale delegation at acceptance (MJ-1), refusals audited and rate-counted for
-- direct API calls (MN-1), no caller-controlled origin/TTL (MN-2), cancelled emails (MN-3), revoke and
-- can_manage under the delegation rule (MN-4), resend by another person (last_sent_by).
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

-- Fixtures: business X with an admin, a Branch Manager (A1), a "super" member (custom organization role with
-- every permission but not business_admin), and two invitee accounts.
insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('f6000000-0000-0000-0000-000000000001', 'admin.h@inv.test', 'authenticated', 'authenticated', now()),
  ('f6000000-0000-0000-0000-000000000002', 'manager.h@inv.test', 'authenticated', 'authenticated', now()),
  ('f6000000-0000-0000-0000-000000000003', 'super.h@inv.test', 'authenticated', 'authenticated', now()),
  ('f6000000-0000-0000-0000-000000000004', 'deputy.h@inv.test', 'authenticated', 'authenticated', now()),
  ('f6000000-0000-0000-0000-000000000005', 'cashier.h@inv.test', 'authenticated', 'authenticated', now());
insert into public.tenants (id, slug, name, industry, status) values
  ('f7000000-0000-0000-0000-00000000000a', 'inv-h', 'Invite H', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('f8000000-0000-0000-0000-0000000000a1', 'f7000000-0000-0000-0000-00000000000a', 'H One', 'Lahore');
insert into public.roles (id, tenant_id, name, scope) values
  ('f9000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-00000000000a', 'Everything H', 'organization');
insert into public.role_permissions (role_id, permission_code)
select 'f9000000-0000-0000-0000-000000000001', code from public.permissions;
insert into public.memberships (id, tenant_id, user_id) values
  ('fa000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-00000000000a', 'f6000000-0000-0000-0000-000000000001'),
  ('fa000000-0000-0000-0000-000000000002', 'f7000000-0000-0000-0000-00000000000a', 'f6000000-0000-0000-0000-000000000002'),
  ('fa000000-0000-0000-0000-000000000003', 'f7000000-0000-0000-0000-00000000000a', 'f6000000-0000-0000-0000-000000000003');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select 'f7000000-0000-0000-0000-00000000000a', x.m::uuid, coalesce(r.id, x.custom::uuid), x.b::uuid
  from (values ('fa000000-0000-0000-0000-000000000001', 'business_admin', null, null),
               ('fa000000-0000-0000-0000-000000000002', 'branch_manager', null, 'f8000000-0000-0000-0000-0000000000a1'),
               ('fa000000-0000-0000-0000-000000000003', null, 'f9000000-0000-0000-0000-000000000001', null)) x(m, k, custom, b)
  left join public.roles r on r.tenant_id is null and r.key = x.k;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
select public.invitation_configure('http://127.0.0.1:3400', 168);

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated, service_role;
create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql as $$ select id from ids where k = p_key $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.role(p_key text) returns uuid language sql as $$
  select id from public.roles where tenant_id is null and key = p_key $$;
grant execute on function pg_temp.role(text) to authenticated, service_role;
create function pg_temp.hash_now(p_invitation uuid) returns text language sql as $$
  select encode(sha256(convert_to(substring(p.variables ->> 'acceptUrl' from '/invite/([A-Za-z0-9_-]{43})$'), 'UTF8')), 'hex')
    from private.email_payloads p join public.email_messages m on m.id = p.message_id
   where m.related_type = 'invitation' and m.related_id = p_invitation order by m.created_at desc limit 1 $$;
create temporary table hashes (k text primary key, h text) on commit drop;
grant select on hashes to service_role;

-- MJ-1: a Branch Manager invites a Branch Manager, is demoted, and the invitation no longer grants it ----------
select pg_temp.as_user('f6000000-0000-0000-0000-000000000002');
set local role authenticated;
insert into ids select 'bm_bm', invitation_id from public.create_invitation('f7000000-0000-0000-0000-00000000000a',
  'deputy.h@inv.test', 'Deputy', 'Manager', pg_temp.role('branch_manager'), 'f8000000-0000-0000-0000-0000000000a1', null);
select ok(pg_temp.id('bm_bm') is not null, 'a Branch Manager invites another Branch Manager for their branch');
reset role;
insert into hashes values ('bm_bm', pg_temp.hash_now(pg_temp.id('bm_bm')));
-- Demotion: Branch Manager → Receptionist.
update public.membership_roles set role_id = pg_temp.role('receptionist') where membership_id = 'fa000000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
select is((select result from public.accept_invitation((select h from hashes where k = 'bm_bm'), 'f6000000-0000-0000-0000-000000000004')),
  'inviter_no_longer_authorised', 'MJ-1: after the inviter is demoted, the invitation cannot be accepted');
reset role;
select is((select count(*)::int from public.memberships where user_id = 'f6000000-0000-0000-0000-000000000004'), 0,
  'MJ-1: no membership was created');
select is((select metadata ->> 'reason' || '/' || (metadata ->> 'sender_refusal') from public.audit_events
            where action = 'invitation.accept_denied' and resource_id = pg_temp.id('bm_bm')::text),
  'inviter_no_longer_authorised/branch_not_covered', 'MJ-1: the refusal is audited with the sender''s current refusal (no user.invite at the branch any more)');
select is((select status from public.invitations where id = pg_temp.id('bm_bm')), 'pending', 'the invitation stays pending (an admin can resend it)');

-- Resend by another person (the admin) makes them the sender: acceptance now works -----------------------------
update public.invitations set last_sent_at = now() - interval '11 minutes' where id = pg_temp.id('bm_bm');
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.resend_invitation(pg_temp.id('bm_bm')), 'resent', 'the admin resends');
reset role;
select is((select last_sent_by::text from public.invitations where id = pg_temp.id('bm_bm')), 'f6000000-0000-0000-0000-000000000001',
  'last_sent_by records the resender');
select ok((select p.variables ->> 'inviterName' = 'Your administrator' from private.email_payloads p join public.email_messages m on m.id = p.message_id
            where m.related_id = pg_temp.id('bm_bm') and m.status = 'queued'), 'the new email names the resender (fallback text: no profile name)');
insert into hashes values ('bm_bm_2', pg_temp.hash_now(pg_temp.id('bm_bm')));
set local role service_role;
select is((select result from public.accept_invitation((select h from hashes where k = 'bm_bm_2'), 'f6000000-0000-0000-0000-000000000004')),
  'accepted', 'accepted under the resender''s authority');
reset role;
select is((select assigned_by::text from public.membership_roles mr join public.memberships m on m.id = mr.membership_id
            where m.user_id = 'f6000000-0000-0000-0000-000000000004'), 'f6000000-0000-0000-0000-000000000001',
  'the role assignment records the sender of the accepted link');

-- MN-1: refusals are returned, audited and keep their rate-limit count ------------------------------------------
select pg_temp.as_user('f6000000-0000-0000-0000-000000000002');  -- now a receptionist: no user.invite
set local role authenticated;
select is((select result from public.create_invitation('f7000000-0000-0000-0000-00000000000a', 'x@inv.test', null, null,
  pg_temp.role('business_admin'), null, null)), 'forbidden', 'MN-1: refusal returned to a direct API caller');
reset role;
select is((select count(*)::int from public.audit_events where action = 'invitation.create_denied'
            and actor_user_id = 'f6000000-0000-0000-0000-000000000002' and outcome = 'denied'), 1,
  'MN-1: the refusal is audited by the database');
select is((select sum(count)::int from private.rate_limits where key = 'invite.create:f6000000-0000-0000-0000-000000000002'), 2,
  'MN-1: the refused attempt counts toward the rate limit (earlier invitation + refusal)');
select pg_temp.as_user('f6000000-0000-0000-0000-000000000003');
set local role authenticated;
select is((select result from public.create_invitation('f7000000-0000-0000-0000-00000000000a', 'y@inv.test', null, null,
  pg_temp.role('business_admin'), null, null)), 'role_not_delegable', 'MN-1: business_admin probe refused');
reset role;
select is((select metadata ->> 'reason' from public.audit_events where action = 'invitation.create_denied'
            and actor_user_id = 'f6000000-0000-0000-0000-000000000003'), 'role_not_delegable', 'MN-1: probe audited with its reason');

-- MN-4: revoke and can_manage follow the delegation rule ---------------------------------------------------------
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'ba', invitation_id from public.create_invitation('f7000000-0000-0000-0000-00000000000a',
  'owner.h2@inv.test', null, null, pg_temp.role('business_admin'), null, null);
select pg_temp.as_user('f6000000-0000-0000-0000-000000000003');
select is((select can_manage from public.list_invitations('f7000000-0000-0000-0000-00000000000a') where id = pg_temp.id('ba')), false,
  'MN-4: can_manage is false for an invitation the viewer could not issue');
select is(public.revoke_invitation(pg_temp.id('ba')), 'role_not_delegable',
  'MN-4: business-wide user.invite without business_admin cannot revoke a business_admin invitation');
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
select is((select can_manage from public.list_invitations('f7000000-0000-0000-0000-00000000000a') where id = pg_temp.id('ba')), true,
  'MN-4: the Business Admin can manage it');

-- MN-3: cancelled emails (also expired-lease processing ones) show as cancelled ----------------------------------
reset role;
update public.email_messages set status = 'processing', attempts = 1, locked_until = now() - interval '1 minute'
 where related_id = pg_temp.id('ba');
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.revoke_invitation(pg_temp.id('ba')), 'revoked', 'the admin revokes');
select is((select delivery_status from public.list_invitations('f7000000-0000-0000-0000-00000000000a') where id = pg_temp.id('ba')),
  'cancelled', 'MN-3: an expired-lease processing email is cancelled and shown as cancelled');
reset role;
select ok(not exists (select 1 from private.email_payloads p join public.email_messages m on m.id = p.message_id
                       where m.related_id = pg_temp.id('ba')), 'MN-3: its token payload is deleted');

-- MN-2: the authenticated API has no origin or TTL parameter -------------------------------------------------------
select is((select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('create_invitation', 'resend_invitation', 'revoke_invitation')),
  array['create_invitation(uuid,text,text,text,uuid,uuid,text)', 'resend_invitation(uuid)', 'revoke_invitation(uuid)'],
  'MN-2: create/resend/revoke take no origin or TTL from the caller');

select * from finish();
rollback;
