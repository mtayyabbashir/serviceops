-- Synthetic LOCAL development data only (docs/DATABASE.md §7). Applied by `pnpm db:reset` on the local
-- stack; never run against staging or production. All businesses, people and addresses are fictional
-- (from the prototype's demo data). Emails use the reserved .test TLD, so nothing can be delivered.
--
-- Local-only login for every persona below:  password = ServiceOps-local-1
-- (documented in docs/ENVIRONMENTS.md; not a secret: the local stack is only reachable from this machine)

-- SAFETY GUARD (review finding M3): refuse to run anywhere except the local Supabase stack. The local
-- stack always uses the publicly documented development JWT secret below; hosted projects never do
-- (their secrets are random). If this guard fires, you are pointing at a real database: stop.
do $$
begin
  if coalesce(current_setting('app.settings.jwt_secret', true), '') <> 'super-secret-jwt-token-with-at-least-32-characters-long' then
    raise exception 'seed.sql is for the local development stack only; refusing to seed this database';
  end if;
end;
$$;

-- Local development only: seeded admins have no authenticator, so the D-07 admin MFA requirement
-- (default ON in every real environment) is switched off here. E2E tests switch it on to test it.
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

-- Tenants ----------------------------------------------------------------------------------------
-- Business settings (FEAT-010): every key is validated by the tenants_settings_valid constraint.
insert into public.tenants (id, slug, name, industry, plan, status, contact_phone, contact_email, address, settings) values
  ('11111111-1111-4111-8111-111111111111', 'elmwood-dental', 'Elmwood Dental Studio', 'Dental Clinic', 'growth', 'active',
   '0300-1112244', 'hello@elmwood.test', 'Sector C, DHA Phase 5, Lahore',
   '{"default_opens_at":"09:00","default_closes_at":"20:00","slot_minutes":30,"cancel_hours":12,"lead_hours":1,
     "deposit_percent":20,"require_deposit":false,"allow_online":true,"send_reminders":true,"notifications":true,
     "default_daily_capacity":10,"max_extra_patients":5,"allow_extended_shifts":true}'),
  ('22222222-2222-4222-8222-222222222222', 'aura-skin', 'Aura Skin & Wellness', 'Aesthetic Clinic', 'growth', 'active',
   '0321-2244556', 'hello@aura.test', 'Block G, Johar Town, Lahore',
   '{"default_opens_at":"10:00","default_closes_at":"21:00","slot_minutes":30,"cancel_hours":8,"lead_hours":2,
     "deposit_percent":25,"require_deposit":true,"allow_online":true,"send_reminders":true,"notifications":true,
     "default_daily_capacity":12,"max_extra_patients":4,"allow_extended_shifts":false}'),
  ('33333333-3333-4333-8333-333333333333', 'momentum-physio', 'Momentum Physio & Rehab', 'Physiotherapy', 'starter', 'trial',
   '0333-6655441', 'hello@momentum.test', 'Model Town, Lahore',
   '{"default_opens_at":"08:00","default_closes_at":"19:00","slot_minutes":30,"cancel_hours":6,"lead_hours":1,
     "deposit_percent":0,"require_deposit":false,"allow_online":true,"send_reminders":true,"notifications":true,
     "default_daily_capacity":8,"max_extra_patients":3,"allow_extended_shifts":false}');

insert into public.branches (id, tenant_id, name, city, address, phone, opens_at, closes_at) values
  ('11111111-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', 'DHA Phase 5', 'Lahore', 'Sector C, DHA Phase 5, Lahore', '042-30011001', '09:00', '20:00'),
  ('11111111-0000-4000-8000-0000000000b2', '11111111-1111-4111-8111-111111111111', 'Gulberg', 'Lahore', 'Main Boulevard, Gulberg III, Lahore', '042-30011002', '10:00', '20:00'),
  ('22222222-0000-4000-8000-0000000000b3', '22222222-2222-4222-8222-222222222222', 'Johar Town', 'Lahore', 'Block G, Johar Town, Lahore', '042-30011003', '10:00', '21:00'),
  ('33333333-0000-4000-8000-0000000000b4', '33333333-3333-4333-8333-333333333333', 'Model Town', 'Lahore', 'Model Town, Lahore', '042-30011004', '08:00', '19:00');

-- Users (auth.users + email identities) ----------------------------------------------------------
with people(id, email, first_name, last_name) as (values
  ('aaaaaaaa-0000-4000-8000-000000000001'::uuid, 'platform@serviceops.test', 'Platform', 'Operator'),
  ('aaaaaaaa-0000-4000-8000-000000000002'::uuid, 'owner@elmwood.test', 'Hassan', 'Malik'),
  ('aaaaaaaa-0000-4000-8000-000000000003'::uuid, 'reception@elmwood.test', 'Sana', 'Javed'),
  ('aaaaaaaa-0000-4000-8000-000000000004'::uuid, 'provider@elmwood.test', 'Hamza', 'Qureshi'),
  ('aaaaaaaa-0000-4000-8000-000000000005'::uuid, 'booking@elmwood.test', 'Amna', 'Tariq'),
  ('aaaaaaaa-0000-4000-8000-000000000006'::uuid, 'suspended@elmwood.test', 'Bilal', 'Ahmed'),
  ('aaaaaaaa-0000-4000-8000-000000000007'::uuid, 'owner@aura.test', 'Mariam', 'Siddiqui'),
  ('aaaaaaaa-0000-4000-8000-000000000008'::uuid, 'multi@serviceops.test', 'Zainab', 'Raza'),
  ('aaaaaaaa-0000-4000-8000-000000000009'::uuid, 'owner@momentum.test', 'Ayesha', 'Khan'),
  -- dedicated to automated password-recovery tests (their passwords change during test runs)
  ('aaaaaaaa-0000-4000-8000-000000000010'::uuid, 'recovery.desktop@elmwood.test', 'Rida', 'Usman'),
  ('aaaaaaaa-0000-4000-8000-000000000011'::uuid, 'recovery.mobile@elmwood.test', 'Omar', 'Farooq'),
  ('aaaaaaaa-0000-4000-8000-000000000012'::uuid, 'recovery.code.desktop@elmwood.test', 'Hira', 'Nadeem'),
  ('aaaaaaaa-0000-4000-8000-000000000013'::uuid, 'recovery.code.mobile@elmwood.test', 'Saad', 'Iqbal'),
  -- dedicated to automated MFA and change-password tests (reset by the e2e global setup)
  ('aaaaaaaa-0000-4000-8000-000000000014'::uuid, 'mfa.desktop@elmwood.test', 'Nida', 'Aslam'),
  ('aaaaaaaa-0000-4000-8000-000000000015'::uuid, 'mfa.mobile@elmwood.test', 'Fahad', 'Mirza'),
  ('aaaaaaaa-0000-4000-8000-000000000016'::uuid, 'password.desktop@elmwood.test', 'Areeba', 'Shah'),
  ('aaaaaaaa-0000-4000-8000-000000000017'::uuid, 'password.mobile@elmwood.test', 'Usman', 'Ali'),
  -- dedicated to automated platform-console tests (factors removed by the e2e global setup)
  ('aaaaaaaa-0000-4000-8000-000000000018'::uuid, 'platform.desktop@serviceops.test', 'Kamran', 'Butt'),
  ('aaaaaaaa-0000-4000-8000-000000000019'::uuid, 'platform.mobile@serviceops.test', 'Sadia', 'Noor'),
  -- FEAT-010: Branch Manager persona (Gulberg branch)
  ('aaaaaaaa-0000-4000-8000-000000000101'::uuid, 'manager@elmwood.test', 'Kashif', 'Rana')
), new_users as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
         extensions.crypt('ServiceOps-local-1', extensions.gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    from people
  returning id, email
)
insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), 'email', id::text, now(), now(), now()
  from new_users;

-- Profiles are created by trigger; fill display names.
update public.profiles p set first_name = v.first_name, last_name = v.last_name
  from (values
    ('aaaaaaaa-0000-4000-8000-000000000001'::uuid, 'Platform', 'Operator'),
    ('aaaaaaaa-0000-4000-8000-000000000002'::uuid, 'Hassan', 'Malik'),
    ('aaaaaaaa-0000-4000-8000-000000000003'::uuid, 'Sana', 'Javed'),
    ('aaaaaaaa-0000-4000-8000-000000000004'::uuid, 'Hamza', 'Qureshi'),
    ('aaaaaaaa-0000-4000-8000-000000000005'::uuid, 'Amna', 'Tariq'),
    ('aaaaaaaa-0000-4000-8000-000000000006'::uuid, 'Bilal', 'Ahmed'),
    ('aaaaaaaa-0000-4000-8000-000000000007'::uuid, 'Mariam', 'Siddiqui'),
    ('aaaaaaaa-0000-4000-8000-000000000008'::uuid, 'Zainab', 'Raza'),
    ('aaaaaaaa-0000-4000-8000-000000000009'::uuid, 'Ayesha', 'Khan'),
    ('aaaaaaaa-0000-4000-8000-000000000010'::uuid, 'Rida', 'Usman'),
    ('aaaaaaaa-0000-4000-8000-000000000011'::uuid, 'Omar', 'Farooq'),
    ('aaaaaaaa-0000-4000-8000-000000000012'::uuid, 'Hira', 'Nadeem'),
    ('aaaaaaaa-0000-4000-8000-000000000013'::uuid, 'Saad', 'Iqbal'),
    ('aaaaaaaa-0000-4000-8000-000000000014'::uuid, 'Nida', 'Aslam'),
    ('aaaaaaaa-0000-4000-8000-000000000015'::uuid, 'Fahad', 'Mirza'),
    ('aaaaaaaa-0000-4000-8000-000000000016'::uuid, 'Areeba', 'Shah'),
    ('aaaaaaaa-0000-4000-8000-000000000017'::uuid, 'Usman', 'Ali'),
    ('aaaaaaaa-0000-4000-8000-000000000018'::uuid, 'Kamran', 'Butt'),
    ('aaaaaaaa-0000-4000-8000-000000000019'::uuid, 'Sadia', 'Noor'),
    ('aaaaaaaa-0000-4000-8000-000000000101'::uuid, 'Kashif', 'Rana')
  ) as v(id, first_name, last_name)
 where p.id = v.id;

insert into public.platform_admins (user_id) values
  ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-000000000018'),
  ('aaaaaaaa-0000-4000-8000-000000000019');

-- Memberships and roles --------------------------------------------------------------------------
insert into public.memberships (id, tenant_id, user_id, status, activated_at, suspended_at, status_reason) values
  ('cccccccc-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000002', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000003', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000004', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000005', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000006', 'suspended', now(), now(), 'Synthetic example of a suspended account'),
  ('cccccccc-0000-4000-8000-000000000007', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-0000-4000-8000-000000000007', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000081', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000008', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000082', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-0000-4000-8000-000000000008', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000009', '33333333-3333-4333-8333-333333333333', 'aaaaaaaa-0000-4000-8000-000000000009', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000010', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000010', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000011', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000011', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000012', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000012', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000013', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000013', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000014', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000014', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000015', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000015', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000016', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000016', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000017', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000017', 'active', now(), null, null),
  ('cccccccc-0000-4000-8000-000000000101', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000101', 'active', now(), null, null);

insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values
    ('cccccccc-0000-4000-8000-000000000002', 'business_admin', null),
    ('cccccccc-0000-4000-8000-000000000003', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000004', 'service_provider', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000005', 'mobile_booking_agent', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000006', 'receptionist', '11111111-0000-4000-8000-0000000000b2'),
    ('cccccccc-0000-4000-8000-000000000007', 'business_admin', null),
    ('cccccccc-0000-4000-8000-000000000081', 'receptionist', '11111111-0000-4000-8000-0000000000b2'),
    ('cccccccc-0000-4000-8000-000000000082', 'cashier', '22222222-0000-4000-8000-0000000000b3'),
    ('cccccccc-0000-4000-8000-000000000009', 'business_admin', null),
    ('cccccccc-0000-4000-8000-000000000010', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000011', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000012', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000013', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000014', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000015', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000016', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000017', 'receptionist', '11111111-0000-4000-8000-0000000000b1'),
    ('cccccccc-0000-4000-8000-000000000101', 'branch_manager', '11111111-0000-4000-8000-0000000000b2')
  ) as x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;

-- Customers (FEAT-013) -----------------------------------------------------------------------------
-- 30 synthetic customers per business with the prototype's names, synthetic 03xx numbers (not real
-- subscribers), segments, consent and notes. Elmwood's first three share one family phone (BR-CU-01).
-- Elmwood's first customer (Ali Raza, 0300 1110001) is used by the E2E tests.
with names(i, full_name) as (
  select ordinality::int - 1, n from unnest(array[
    'Ali Raza', 'Ayesha Tariq', 'Hamza Ashraf', 'Mariam Shah', 'Saad Ahmed', 'Hina Akram', 'Faizan Butt',
    'Eman Yousaf', 'Musa Shahbaz', 'Sara Aslam', 'Bilal Arshad', 'Amna Rafique', 'Usman Latif', 'Sadia Anwar',
    'Fahad Mehmood', 'Ibrahim Rauf', 'Laiba Malik', 'Arham Siddiqui', 'Sana Sheikh', 'Mustafa Akbar',
    'Zoya Rehman', 'Hamza Ahmed', 'Aiman Khalid', 'Daniyal Mir', 'Rida Safdar', 'Hassan Abbas', 'Maha Zafar',
    'Rameez Khan', 'Areeba Anjum', 'Urooj Iqbal']) with ordinality as n
), businesses(k, tenant_id, branch_id, owner_id, prefix) as (values
  (0, '11111111-1111-4111-8111-111111111111'::uuid, '11111111-0000-4000-8000-0000000000b1'::uuid, 'aaaaaaaa-0000-4000-8000-000000000002'::uuid, '+92300111'),
  (1, '22222222-2222-4222-8222-222222222222'::uuid, '22222222-0000-4000-8000-0000000000b3'::uuid, 'aaaaaaaa-0000-4000-8000-000000000007'::uuid, '+92321222'),
  (2, '33333333-3333-4333-8333-333333333333'::uuid, '33333333-0000-4000-8000-0000000000b4'::uuid, 'aaaaaaaa-0000-4000-8000-000000000009'::uuid, '+92333444')
)
insert into public.customers (id, tenant_id, full_name, phone_e164, email, segment, tags, notes, marketing_opt_in,
                              marketing_opt_in_at, preferred_branch_id, created_by, updated_by, created_at)
select ('cccc0000-0000-4000-8000-' || lpad((b.k * 100 + n.i + 1)::text, 12, '0'))::uuid,
       b.tenant_id,
       n.full_name,
       b.prefix || lpad((case when b.k = 0 and n.i < 3 then 1 else n.i + 1 end)::text, 4, '0'),
       case when n.i % 3 = 0 then null else 'customer' || (b.k * 30 + n.i + 1) || '@example.test' end,
       case when n.i % 6 = 0 then 'vip' when n.i % 5 = 0 then 'returning' when n.i % 11 = 0 then 'lapsed' else 'standard' end,
       case when n.i % 7 = 0 then array['Family plan'] when n.i % 8 = 0 then array['Corporate', 'Referral'] else '{}' end,
       case when n.i % 4 = 0 then 'Prefers afternoon slots' when n.i = 1 then 'Shares the family phone with Ali Raza' end,
       n.i % 9 <> 0,
       case when n.i % 9 <> 0 then now() - make_interval(days => n.i * 3 + 6) end,
       case when n.i % 2 = 0 then b.branch_id end,
       b.owner_id, b.owner_id,
       now() - make_interval(days => n.i * 3 + 6)
  from names n cross join businesses b;

-- One archived record per business, to show the status filter.
update public.customers set status = 'archived', archived_at = now() - interval '10 days'
 where id in ('cccc0000-0000-4000-8000-000000000030', 'cccc0000-0000-4000-8000-000000000130', 'cccc0000-0000-4000-8000-000000000230');

select private.log_audit_event('system.seeded', null, 'database', 'local', 'success', '{"note":"synthetic local seed"}'::jsonb, null, 'system');

-- FEAT-009: synthetic activity for the Activity & audit screen (Elmwood and Aura). The database stamps
-- every audit row with now() (no backdating), so these all share the seed time.
select private.log_audit_event('role.created', '11111111-1111-4111-8111-111111111111', 'role', 'seed-role-front-desk-lead', 'success',
  '{"name":"Front Desk Lead","scope":"branch","view_mode":"full","version":1,"permissions":["appointment.view","customer.view"]}'::jsonb,
  null, 'user', 'aaaaaaaa-0000-4000-8000-000000000002');
select private.log_audit_event('role.updated', '11111111-1111-4111-8111-111111111111', 'role', 'seed-role-front-desk-lead', 'success',
  '{"name":"Front Desk Lead","version":2,"permissions":["appointment.view","customer.view","payment.record"],"previous":{"name":"Front Desk Lead","version":1}}'::jsonb,
  null, 'user', 'aaaaaaaa-0000-4000-8000-000000000002');
select private.log_audit_event('access.role_change.denied', '11111111-1111-4111-8111-111111111111', 'access', null, 'denied',
  '{"reason":"forbidden"}'::jsonb, null, 'user', 'aaaaaaaa-0000-4000-8000-000000000003');
select private.log_audit_event('role.created', '22222222-2222-4222-8222-222222222222', 'role', 'seed-role-aura-therapist', 'success',
  '{"name":"Senior Therapist","scope":"branch","view_mode":"full","version":1,"permissions":["appointment.view"]}'::jsonb,
  null, 'user', 'aaaaaaaa-0000-4000-8000-000000000007');
