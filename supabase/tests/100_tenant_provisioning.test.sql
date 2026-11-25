-- FEAT-008b: provision_tenant (platform-only onboarding), owner invitation, acceptance and platform resend.
begin;
create extension if not exists pgtap with schema extensions;
select plan(49);

-- Fixtures: a platform admin with a verified factor, one without a factor, a business admin of another
-- business, and the future owner's account (created later, as the acceptance flow would).
insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('fb000000-0000-0000-0000-000000000001', 'platform.ob@test.local', 'authenticated', 'authenticated', now()),
  ('fb000000-0000-0000-0000-000000000002', 'nofactor.ob@test.local', 'authenticated', 'authenticated', now()),
  ('fb000000-0000-0000-0000-000000000003', 'admin.ob@test.local', 'authenticated', 'authenticated', now()),
  ('fb000000-0000-0000-0000-000000000004', 'platform2.ob@test.local', 'authenticated', 'authenticated', now());
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  ('fb100000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000001', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP'),
  ('fb100000-0000-0000-0000-000000000003', 'fb000000-0000-0000-0000-000000000003', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP'),
  ('fb100000-0000-0000-0000-000000000004', 'fb000000-0000-0000-0000-000000000004', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.platform_admins (user_id) values
  ('fb000000-0000-0000-0000-000000000001'), ('fb000000-0000-0000-0000-000000000002'), ('fb000000-0000-0000-0000-000000000004');
insert into public.profiles (id, first_name, last_name) values ('fb000000-0000-0000-0000-000000000001', 'Pat', 'Form')
on conflict (id) do update set first_name = excluded.first_name;
insert into public.tenants (id, slug, name, industry, status) values
  ('fb200000-0000-0000-0000-00000000000a', 'ob-other', 'OB Other Clinic', 'Dental Clinic', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('fb300000-0000-0000-0000-000000000003', 'fb200000-0000-0000-0000-00000000000a', 'fb000000-0000-0000-0000-000000000003');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'fb200000-0000-0000-0000-00000000000a', 'fb300000-0000-0000-0000-000000000003', id
  from public.roles where tenant_id is null and key = 'business_admin';
delete from private.rate_limits;
select public.invitation_configure('http://127.0.0.1:3900', 168);

create function pg_temp.as_user(p_sub text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
-- Wizard defaults; individual tests override a field.
create function pg_temp.prov(p_request uuid, p_name text, p_email text default 'owner.ob@test.local',
  p_opens time default '10:00', p_closes time default '19:00', p_service text default 'Initial consultation',
  p_resource text default 'Room', p_industry text default 'Dental Clinic')
returns table (result text, tenant_id uuid, tenant_slug text, invitation_id uuid) language sql as $$
  select * from public.provision_tenant(p_request, p_name, p_industry, '+92 300 1234567', p_email, 'Sana', 'Malik',
    'growth', 'Gulberg Branch', 'Lahore', '12 Main Boulevard', p_opens, p_closes, p_service, 30, 300000, p_resource);
$$;
grant execute on function pg_temp.as_user(text, text), pg_temp.prov(uuid, text, text, time, time, text, text, text)
  to authenticated;
create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated, service_role;

-- Grants --------------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.provision_tenant(uuid, text, text, text, text, text, text, text, text, text, text, time, time, text, integer, bigint, text)', 'execute'),
  'anon cannot call provision_tenant');
select ok(not has_function_privilege('anon', 'public.platform_resend_owner_invitation(uuid)', 'execute'),
  'anon cannot call platform_resend_owner_invitation');

-- Platform-only, aal2, verified factor (AC-008b-07) ------------------------------------------------------------
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Aal One Clinic')$$, 'P0001', 'forbidden',
  'a platform admin at aal1 cannot provision');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000002');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'No Factor Clinic')$$, 'P0001', 'forbidden',
  'a platform grant without a verified factor cannot provision');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000003');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Business Admin Clinic')$$, 'P0001', 'forbidden',
  'a Business Admin (not platform) cannot provision');
select is(public.platform_resend_owner_invitation('fb200000-0000-0000-0000-00000000000a'), 'forbidden',
  'a Business Admin cannot resend owner invitations');
reset role;
select is((select count(*)::int from public.tenants where name in ('Aal One Clinic', 'No Factor Clinic', 'Business Admin Clinic')), 0,
  'refused calls created nothing');

-- Happy path (AC-008b-01/02) ------------------------------------------------------------------------------------
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids select 'req1', 'fb900000-0000-0000-0000-000000000001';
insert into ids select 't1', tenant_id from pg_temp.prov('fb900000-0000-0000-0000-000000000001', '  Lahore   Smile Studio ');
reset role;

select is((select row(slug::text, name, industry, plan, status, contact_phone, created_by)::text from public.tenants
            where id = (select id from ids where k = 't1')),
  row('lahore-smile-studio', 'Lahore Smile Studio', 'Dental Clinic', 'growth', 'trial', '+92 300 1234567',
      'fb000000-0000-0000-0000-000000000001'::uuid)::text,
  'business created in trial with a generated slug and a normalised name');
select ok((select private.tenant_settings_error(settings) is null and settings ->> 'default_opens_at' = '10:00'
                  and settings ->> 'default_closes_at' = '19:00' and (settings ->> 'slot_minutes')::int = 30
             from public.tenants where id = (select id from ids where k = 't1')),
  'settings are complete FEAT-010 defaults with the branch hours, valid under the CHECK');
select is((select row(name, city, address, opens_at, closes_at, status)::text from public.branches
            where tenant_id = (select id from ids where k = 't1')),
  row('Gulberg Branch', 'Lahore', '12 Main Boulevard', '10:00'::time, '19:00'::time, 'active')::text,
  'first branch created with its hours');
select is((select row(s.name, c.name, s.duration_minutes, s.price_paisa, s.status)::text
             from public.services s join public.service_categories c on c.id = s.category_id
            where s.tenant_id = (select id from ids where k = 't1')),
  row('Initial consultation', 'General', 30, 300000::bigint, 'active')::text, 'starter service created (paisa)');
select is((select count(*)::int from public.service_branches sb join public.branches b on b.id = sb.branch_id
            where sb.tenant_id = (select id from ids where k = 't1')), 1, 'starter service offered at the first branch');
select is((select row(r.name, t.name, r.capacity)::text from public.resources r join public.resource_types t on t.id = r.resource_type_id
            where r.tenant_id = (select id from ids where k = 't1')),
  row('Room 01', 'Room', 1)::text, 'starter resource created at the first branch');
select is((select count(*)::int from public.service_resource_requirements where tenant_id = (select id from ids where k = 't1')), 1,
  'starter service requires the starter resource type');

insert into ids select 'inv1', id from public.invitations where tenant_id = (select id from ids where k = 't1');
select is((select row(i.email::text, i.first_name, i.last_name, r.key, i.branch_id, i.status, i.issued_by_platform,
                      i.invited_by, length(i.token_hash))::text
             from public.invitations i join public.roles r on r.id = i.role_id
            where i.id = (select id from ids where k = 'inv1')),
  row('owner.ob@test.local', 'Sana', 'Malik', 'business_admin', null::uuid, 'pending', true,
      'fb000000-0000-0000-0000-000000000001'::uuid, 32)::text,
  'owner gets one pending business_admin invitation (business-wide), 32-byte hash stored');
select ok((select i.expires_at between now() + interval '167 hours' and now() + interval '169 hours'
             from public.invitations i where i.id = (select id from ids where k = 'inv1')), 'invitation uses the configured TTL');
select ok((select sha256(convert_to(substring(p.variables ->> 'acceptUrl' from '/invite/(.+)$'), 'UTF8')) = i.token_hash
                  and p.variables ->> 'acceptUrl' like 'http://127.0.0.1:3900/invite/%'
                  and position(encode(i.token_hash, 'hex') in p.variables::text) = 0
             from public.invitations i
             join public.email_messages m on m.related_type = 'invitation' and m.related_id = i.id
             join private.email_payloads p on p.message_id = m.id
            where i.id = (select id from ids where k = 'inv1')),
  'the raw token exists only in the queued email link; the table stores its hash');
select is((select row(m.type, m.status, m.recipient_email::text, p.variables ->> 'inviterName', p.variables ->> 'businessName')::text
             from public.email_messages m join private.email_payloads p on p.message_id = m.id
            where m.related_id = (select id from ids where k = 'inv1')),
  row('invitation', 'queued', 'owner.ob@test.local', 'The ServiceOps team', 'Lahore Smile Studio')::text,
  'invitation email queued in the outbox (sent after commit), signed by the platform');
select is((select count(*)::int from public.memberships where tenant_id = (select id from ids where k = 't1')), 0,
  'D8-5: nobody, in particular not the platform admin, is a member yet');
select is((select count(*)::int from public.audit_events where action = 'platform.tenant.provisioned'
            and tenant_id = (select id from ids where k = 't1') and actor_type = 'platform_admin'
            and actor_user_id = 'fb000000-0000-0000-0000-000000000001'
            and metadata ->> 'invitation_id' = (select id::text from ids where k = 'inv1')), 1,
  'provisioning audited as platform.tenant.provisioned');
select is((select count(*)::int from public.audit_events where action = 'invitation.created' and actor_type = 'platform_admin'
            and resource_id = (select id::text from ids where k = 'inv1') and metadata ->> 'via' = 'platform'), 1,
  'owner invitation audited as invitation.created via platform');

-- Directory shows "Owner invited" ------------------------------------------------------------------------------
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select row(owners, owner_invitation ->> 'status', owner_invitation ->> 'email', owner_invitation ->> 'delivery')::text
             from public.platform_tenant_directory() where tenant_id = (select id from ids where k = 't1')),
  row('[]'::jsonb, 'pending', 'owner.ob@test.local', 'queued')::text, 'directory: no owner yet, invitation pending');

-- Idempotency (D8b-6) --------------------------------------------------------------------------------------------
select is((select row(result, tenant_id)::text from pg_temp.prov('fb900000-0000-0000-0000-000000000001', 'Lahore Smile Studio')),
  row('already_provisioned', (select id from ids where k = 't1'))::text, 'a double submit returns the first business');
reset role;
select is((select count(*)::int from public.tenants where name_normalized = 'lahore smile studio'), 1, 'double submit created nothing');
select is((select count(*)::int from public.invitations where tenant_id = (select id from ids where k = 't1')), 1,
  'double submit sent no second invitation');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000004');
set local role authenticated;
select throws_ok($$select * from pg_temp.prov('fb900000-0000-0000-0000-000000000001', 'Lahore Smile Studio')$$,
  'P0001', 'invalid_input', 'another admin cannot replay someone else''s request id');

-- Validation and uniqueness (AC-008b-03/04) -----------------------------------------------------------------------
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'LAHORE smile   studio')$$, 'P0001', 'business_name_taken',
  'names are unique regardless of case and spacing');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Service-Ops Clinic')$$, 'P0001', 'business_name_reserved',
  'D10-13: names that pass for the platform are reserved');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Hours Clinic', p_opens => '20:00', p_closes => '09:00')$$,
  'P0001', 'invalid_hours', 'BR-WF-06: closing must be after opening');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Industry Clinic', p_industry => 'Casino')$$,
  'P0001', 'invalid_industry', 'industry must be one of the offered industries');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Email Clinic', p_email => 'not-an-email')$$,
  'P0001', 'invalid_email', 'owner email validated');
select throws_ok($$select * from pg_temp.prov(gen_random_uuid(), 'Self Clinic', p_email => 'PLATFORM2.ob@test.local')$$,
  'P0001', 'owner_is_platform_admin', 'D8b-7: a platform admin cannot be invited as an owner');
select is((select tenant_slug from pg_temp.prov(gen_random_uuid(), 'Lahore Smile Studio!', p_email => 'second.ob@test.local',
                                                 p_service => null, p_resource => null)),
  'lahore-smile-studio-2', 'slugs are unique: a colliding slug gets a suffix');
reset role;
insert into ids select 't2', id from public.tenants where slug = 'lahore-smile-studio-2';
select is((select count(*)::int from public.services where tenant_id = (select id from ids where k = 't2'))
          + (select count(*)::int from public.resources where tenant_id = (select id from ids where k = 't2')), 0,
  'step 3 is optional: no starter service or resource when left empty');

-- Atomicity (AC-008b-05): a failure after the inserts (email cannot be queued) leaves nothing behind -------------------
delete from private.app_settings where key = 'invitation_link_origin';
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select * from pg_temp.prov('fb900000-0000-0000-0000-0000000000a7', 'Atomic Clinic', p_email => 'atomic.ob@test.local')$$,
  'P0001', 'not_configured', 'provisioning fails when the invitation email cannot be queued');
reset role;
select is((select count(*)::int from public.tenants where name = 'Atomic Clinic')
          + (select count(*)::int from public.invitations where email = 'atomic.ob@test.local')
          + (select count(*)::int from private.tenant_provisioning_requests where request_id = 'fb900000-0000-0000-0000-0000000000a7'), 0,
  'one transaction: no business, branch, invitation or request row survives a failure');
select public.invitation_configure('http://127.0.0.1:3900', 168);

-- Resend (AC-008b-06) -------------------------------------------------------------------------------------------
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.platform_resend_owner_invitation((select id from ids where k = 't1')), 'resend_too_soon',
  'resend waits 10 minutes between sends');
reset role;
create temporary table old_hash on commit drop as select token_hash from public.invitations where id = (select id from ids where k = 'inv1');
update public.invitations set last_sent_at = now() - interval '11 minutes' where id = (select id from ids where k = 'inv1');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.platform_resend_owner_invitation((select id from ids where k = 't1')), 'resent', 'platform admin resends the owner invitation');
reset role;
select ok((select i.token_hash <> (select token_hash from old_hash) and i.send_count = 2 from public.invitations i
            where i.id = (select id from ids where k = 'inv1')), 'resend rotates the token (old link dead)');
select is((select count(*)::int from public.audit_events where action = 'platform.owner_invitation.resent'
            and tenant_id = (select id from ids where k = 't1') and actor_type = 'platform_admin'), 1, 'resend audited');

-- Acceptance: the platform sender rule (D8b-4) ---------------------------------------------------------------------
insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('fb000000-0000-0000-0000-0000000000a1', 'owner.ob@test.local', 'authenticated', 'authenticated', now()),
  ('fb000000-0000-0000-0000-0000000000a2', 'second.ob@test.local', 'authenticated', 'authenticated', now());
set local role service_role;
select is((select inviter_name from public.invitation_preview(
            (select encode(token_hash, 'hex') from public.invitations where id = (select id from ids where k = 'inv1')))),
  'The ServiceOps team', 'the invitation page shows the platform as sender');
reset role;
update public.platform_admins set revoked_at = now() where user_id = 'fb000000-0000-0000-0000-000000000001';
set local role service_role;
select is((select result from public.accept_invitation(
            (select encode(token_hash, 'hex') from public.invitations where id = (select id from ids where k = 'inv1')),
            'fb000000-0000-0000-0000-0000000000a1')),
  'inviter_no_longer_authorised', 'a revoked platform grant invalidates the owner link (control)');
reset role;
update public.platform_admins set revoked_at = null where user_id = 'fb000000-0000-0000-0000-000000000001';
set local role service_role;
select is((select result from public.accept_invitation(
            (select encode(token_hash, 'hex') from public.invitations where id = (select id from ids where k = 'inv1')),
            'fb000000-0000-0000-0000-0000000000a1')),
  'accepted', 'the owner accepts the platform invitation');
reset role;
select ok(private.user_is_business_admin('fb000000-0000-0000-0000-0000000000a1', (select id from ids where k = 't1')),
  'the owner is the business''s Business Admin');
select is((select count(*)::int from public.memberships where user_id = 'fb000000-0000-0000-0000-000000000001'
            and tenant_id in ((select id from ids where k = 't1'), (select id from ids where k = 't2'))), 0,
  'D8-5: the platform admin never became a member');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.platform_resend_owner_invitation((select id from ids where k = 't1')), 'owner_already_active',
  'no resend once the business has an owner');
select is((select row(owners ->> 0, owner_invitation ->> 'status')::text from public.platform_tenant_directory()
            where tenant_id = (select id from ids where k = 't1')),
  row('{"name": "Sana Malik", "email": "owner.ob@test.local"}', 'accepted')::text, 'directory shows the owner after acceptance');

-- An expired owner invitation is re-issued as a new pending invitation.
reset role;
update public.invitations set expires_at = now() - interval '1 minute', last_sent_at = now() - interval '8 days'
 where tenant_id = (select id from ids where k = 't2');
select pg_temp.as_user('fb000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.platform_resend_owner_invitation((select id from ids where k = 't2')), 'resent', 'an expired owner invitation can be re-issued');
reset role;
select is((select string_agg(status, ',' order by status) from public.invitations where tenant_id = (select id from ids where k = 't2')),
  'expired,pending', 're-issue: the old invitation is expired and a new one is pending');

select * from finish();
rollback;
