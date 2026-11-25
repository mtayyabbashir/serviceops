-- FEAT-002: tenancy isolation, RLS per persona, integrity and audit immutability (FSD AC-002-01..14).
-- Self-contained fixtures (independent of seed.sql); everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(58);

-- Fixtures (as postgres) ------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-0000-0000-00000000000a', 'admin.a@test.local', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-00000000000b', 'recep.a@test.local', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-00000000000c', 'susp.a@test.local', 'authenticated', 'authenticated'),
  ('b0000000-0000-0000-0000-00000000000a', 'admin.b@test.local', 'authenticated', 'authenticated'),
  ('c0000000-0000-0000-0000-00000000000a', 'multi@test.local', 'authenticated', 'authenticated'),
  ('d0000000-0000-0000-0000-00000000000a', 'platform@test.local', 'authenticated', 'authenticated'),
  ('e0000000-0000-0000-0000-00000000000a', 'admin.s@test.local', 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-00000000000a', 'outsider@test.local', 'authenticated', 'authenticated');

insert into public.tenants (id, slug, name, industry, plan, status) values
  ('10000000-0000-0000-0000-00000000000a', 'test-tenant-a', 'Test Tenant A', 'Dental Clinic', 'growth', 'active'),
  ('10000000-0000-0000-0000-00000000000b', 'test-tenant-b', 'Test Tenant B', 'Salon & Spa', 'starter', 'trial'),
  ('10000000-0000-0000-0000-00000000000c', 'test-tenant-s', 'Test Tenant Suspended', 'Physiotherapy', 'starter', 'suspended');

insert into public.branches (id, tenant_id, name, city) values
  ('20000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-00000000000a', 'A One', 'Lahore'),
  ('20000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-00000000000a', 'A Two', 'Lahore'),
  ('20000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-00000000000b', 'B One', 'Lahore'),
  ('20000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-00000000000c', 'S One', 'Lahore');

insert into public.memberships (id, tenant_id, user_id, status) values
  ('30000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'active'),
  ('30000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000b', 'active'),
  ('30000000-0000-0000-0000-0000000000a3', '10000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000c', 'suspended'),
  ('30000000-0000-0000-0000-0000000000a4', '10000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000a', 'active'),
  ('30000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000a', 'active'),
  ('30000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-00000000000a', 'active'),
  ('30000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-00000000000a', 'active');

insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values
    ('30000000-0000-0000-0000-0000000000a1', 'business_admin', null),
    ('30000000-0000-0000-0000-0000000000a2', 'receptionist', '20000000-0000-0000-0000-0000000000a1'),
    ('30000000-0000-0000-0000-0000000000a3', 'business_admin', null),
    ('30000000-0000-0000-0000-0000000000a4', 'receptionist', '20000000-0000-0000-0000-0000000000a2'),
    ('30000000-0000-0000-0000-0000000000b1', 'business_admin', null),
    ('30000000-0000-0000-0000-0000000000b2', 'business_admin', null),
    ('30000000-0000-0000-0000-0000000000c1', 'business_admin', null)
  ) as x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;

insert into public.platform_admins (user_id) values ('d0000000-0000-0000-0000-00000000000a');
-- FEAT-008 D8-7: platform access also needs a verified authenticator.
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('d5000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000a', 'Phone', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.roles (id, tenant_id, name, scope) values
  ('40000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-00000000000a', 'A Custom Role', 'branch'),
  ('40000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-00000000000b', 'B Custom Role', 'organization');
select private.log_audit_event('test.event_a', '10000000-0000-0000-0000-00000000000a');
select private.log_audit_event('test.event_b', '10000000-0000-0000-0000-00000000000b');

-- Integrity (as postgres) ------------------------------------------------------------------------
select is((select count(*)::int from public.profiles where id = 'f0000000-0000-0000-0000-00000000000a'), 1,
  'FR-002-11: a profile is created for every new identity');
select throws_ok($$insert into public.membership_roles (tenant_id, membership_id, role_id)
  select '10000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', id from public.roles where key = 'cashier'$$,
  '23514', null, 'AC-002-13: branch-scoped role without a branch is rejected');
select throws_ok($$insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select '10000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', id, '20000000-0000-0000-0000-0000000000a1' from public.roles where key = 'business_admin'$$,
  '23514', null, 'AC-002-13: organization role with a branch is rejected');
select throws_ok($$insert into public.membership_roles (tenant_id, membership_id, role_id)
  values ('10000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', '40000000-0000-0000-0000-0000000000b1')$$,
  '23514', null, 'AC-002-13: another tenant''s custom role is rejected');
select throws_ok($$insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select '10000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', id, '20000000-0000-0000-0000-0000000000b1' from public.roles where key = 'cashier'$$,
  '23503', null, 'AC-002-13: another tenant''s branch is rejected (composite FK)');
select throws_ok($$insert into public.membership_roles (tenant_id, membership_id, role_id)
  select '10000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-0000000000a2', id from public.roles where key = 'business_admin'$$,
  '23503', null, 'composite FK: a membership cannot be assigned under another tenant');
select throws_ok($$update public.roles set name = 'Owner' where key = 'business_admin'$$,
  '42501', null, 'BR-RL-04: system roles are read-only');
select throws_ok($$delete from public.role_permissions where role_id = (select id from public.roles where key = 'cashier') and permission_code = 'payment.record'$$,
  '42501', null, 'BR-RL-04: system role grants are read-only');
select throws_ok($$insert into public.branches (tenant_id, name, city, opens_at, closes_at)
  values ('10000000-0000-0000-0000-00000000000a', 'Backwards', 'Lahore', '18:00', '09:00')$$,
  '23514', null, 'BR-WF-06: closing time must be after opening time');
select throws_ok($$insert into public.tenants (slug, name, industry) values ('dup-name', '  test   tenant a ', 'Other')$$,
  '23505', null, 'BR-TN-01: business names are unique ignoring case and spacing');
select throws_ok($$insert into public.tenants (slug, name, industry) values ('Bad Slug!', 'Slug Test', 'Other')$$,
  '23514', null, 'tenant slug must be URL-safe');

-- System role grants (AC-002-14) ------------------------------------------------------------------
select is((select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.key = 'business_admin'),
  (select count(*)::int from public.permissions), 'Business Admin holds every permission');
select is((select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
             join public.permissions p on p.code = rp.permission_code where r.key = 'mobile_booking_agent' and p.is_high_privilege), 0,
  'BR-RL-02: the mobile role holds no high-privilege permission');
select ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
             where r.key = 'receptionist' and rp.permission_code = 'payment.refund'),
  'D-06: receptionists cannot refund');

-- Audit immutability (AC-002-10), as the table owner ---------------------------------------------
select throws_ok($$update public.audit_events set action = 'test.tampered'$$, '42501', null, 'audit: UPDATE is refused even for the owner');
select throws_ok($$delete from public.audit_events where action = 'test.event_a'$$, '42501', null, 'audit: DELETE inside retention is refused');
select throws_ok($$truncate public.audit_events$$, '42501', null, 'audit: TRUNCATE is refused');
-- Simulate a row older than retention (the force-time trigger stamps now() on normal inserts).
alter table public.audit_events disable trigger audit_events_force_time;
insert into public.audit_events (occurred_at, actor_type, action) values (now() - interval '3 years', 'system', 'test.expired');
alter table public.audit_events enable trigger audit_events_force_time;
select lives_ok($$delete from public.audit_events where action = 'test.expired'$$, 'audit: DELETE after the 2-year retention is allowed');

-- Rate limiter (AC-002-12) ----------------------------------------------------------------------
select is(array[private.rate_limit_hit('t:k1', 3, 60), private.rate_limit_hit('t:k1', 3, 60), private.rate_limit_hit('t:k1', 3, 60),
                private.rate_limit_hit('t:k1', 3, 60), private.rate_limit_hit('t:k2', 3, 60)],
  array[true, true, true, false, true], 'rate limiter: 4th hit in the window is denied; other keys unaffected');

-- Persona: Business Admin of A ------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is((select array_agg(slug::text order by slug) from public.tenants), array['test-tenant-a'], 'AC-002-01: admin A sees only tenant A');
select is((select count(*)::int from public.branches where tenant_id <> '10000000-0000-0000-0000-00000000000a'), 0, 'AC-002-01: admin A sees no other tenant''s branches');
select is((select count(*)::int from public.branches), 2, 'AC-002-01: admin A sees both of A''s branches');
select is((select count(*)::int from public.memberships where tenant_id <> '10000000-0000-0000-0000-00000000000a'), 0, 'AC-002-01: admin A sees no other tenant''s memberships');
select throws_ok($$insert into public.branches (tenant_id, name, city) values ('10000000-0000-0000-0000-00000000000b', 'Intrusion', 'Lahore')$$,
  '42501', null, 'AC-002-02: admin A cannot create a branch in tenant B');
select lives_ok($$select public.save_branch('10000000-0000-0000-0000-00000000000a', null, 'A Three', 'Lahore', null, null, '09:00', '20:00', 'active', null)$$,
  'AC-002-02: admin A can create a branch in tenant A (FEAT-010: through save_branch)');
select throws_ok($$update public.branches set city = 'Hacked' where tenant_id = '10000000-0000-0000-0000-00000000000b' returning 1$$,
  '42501', null, 'admin A cannot update tenant B''s branches (FEAT-010: no direct branch writes at all)');
select throws_ok($$delete from public.branches where id = '20000000-0000-0000-0000-0000000000a2'$$, '42501', null, 'branches cannot be deleted (suspend instead)');
select throws_ok($$insert into public.memberships (tenant_id, user_id) values ('10000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-00000000000a')$$,
  '42501', null, 'AC-002-08: no direct membership inserts (no self-join into tenant B)');
select throws_ok($$insert into public.roles (tenant_id, name) values ('10000000-0000-0000-0000-00000000000a', 'Sneaky Role')$$,
  '42501', null, 'AC-002-08: no direct role inserts');
select throws_ok($$insert into public.audit_events (actor_type, action) values ('user', 'test.forged')$$,
  '42501', null, 'AC-002-08: no direct audit inserts');
select throws_ok($$select private.log_audit_event('test.forged')$$, '42501', null, 'audit writer is not callable by users');
select throws_ok($$select public.check_rate_limit('x', 1, 60)$$, '42501', null, 'rate limiter is not callable by users');
select is((select array_agg(action order by action) from public.audit_events), array['branch.created', 'test.event_a'], 'FR-002-07: admin A sees only tenant A audit events (incl. the FEAT-010 branch.created above)');
select ok((select count(*) from public.profiles where id = 'a0000000-0000-0000-0000-00000000000b') = 1
      and (select count(*) from public.profiles where id = 'b0000000-0000-0000-0000-00000000000a') = 0,
  'FR-002-03: admin A sees A members'' profiles, not tenant B''s');
select lives_ok($$update public.profiles set first_name = 'Hassan' where id = 'a0000000-0000-0000-0000-00000000000a'$$, 'AC-002-07: users can edit their own name');
select is_empty($$update public.profiles set first_name = 'Mallory' where id = 'a0000000-0000-0000-0000-00000000000b' returning 1$$,
  'AC-002-07: users cannot edit another user''s profile');
select throws_ok($$update public.profiles set last_seen_at = now() where id = 'a0000000-0000-0000-0000-00000000000a'$$,
  '42501', null, 'AC-002-07: protected profile columns cannot be edited');
select ok(private.has_permission('10000000-0000-0000-0000-00000000000a', 'branch.manage')
      and not private.has_permission('10000000-0000-0000-0000-00000000000b', 'branch.manage'),
  'has_permission is scoped per tenant');
select is((select count(*)::int from public.roles where tenant_id is not null), 1, 'admin A sees only tenant A custom roles');

-- Persona: Receptionist of A (branch A One) -----------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.branches), 3, 'AC-002-03: receptionist can read the tenant''s branches');
select throws_ok($$insert into public.branches (tenant_id, name, city) values ('10000000-0000-0000-0000-00000000000a', 'Recep Branch', 'Lahore')$$,
  '42501', null, 'AC-002-03: receptionist cannot create branches');
select throws_ok($$update public.branches set city = 'Karachi' where tenant_id = '10000000-0000-0000-0000-00000000000a' returning 1$$,
  '42501', null, 'AC-002-03: receptionist cannot update branches');
select is((select count(*)::int from public.audit_events), 0, 'receptionist cannot read the audit log');
select is((select count(*)::int from public.memberships), 1, 'receptionist sees only their own membership');
select ok(private.has_branch_permission('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-0000000000a1', 'payment.record')
      and not private.has_branch_permission('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-0000000000a2', 'payment.record'),
  'AC-002-11: a branch-scoped grant applies only to its branch');

-- Persona: suspended member of A ----------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000c","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.tenants) + (select count(*)::int from public.branches) + (select count(*)::int from public.audit_events), 0,
  'AC-002-04: a suspended member sees nothing of the tenant');
select is((select status from public.memberships), 'suspended', 'AC-002-04: a suspended member still sees their own (suspended) membership');

-- Persona: admin of a suspended tenant ----------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.tenants) + (select count(*)::int from public.branches), 0,
  'AC-002-05: members of a suspended tenant see nothing of it');

-- Persona: member of two tenants ----------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.tenants), 2, 'AC-002-11: a two-tenant member sees both tenants');
select ok(not private.has_permission('10000000-0000-0000-0000-00000000000a', 'branch.manage')
      and private.has_permission('10000000-0000-0000-0000-00000000000b', 'branch.manage'),
  'AC-002-11: permissions are evaluated per tenant (receptionist in A, admin in B)');

-- Persona: platform admin -----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.tenants), 0, 'AC-002-09: platform admin at aal1 (second step not passed) has no platform access');
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal2"}', true);
select ok((select count(*) from public.tenants where slug like 'test-tenant-%') = 3, 'AC-002-09: platform admin with aal2 sees all tenants, including suspended');
select is((select count(*)::int from public.audit_events where action like 'test.event_%'), 0, 'FEAT-008 D8-8: platform admins do not read businesses'' internal audit events');
select throws_ok($$insert into public.tenants (slug, name, industry) values ('plat-made', 'Platform Made', 'Other')$$,
  '42501', null, 'platform admins have no direct write path (provisioning RPC comes in FEAT-008)');

-- Persona: signed-in outsider -------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select ok((select count(*) from public.roles where tenant_id is null) = 6 and (select count(*) from public.roles where tenant_id is not null) = 0,
  'FR-002-05: system roles are visible to any user; other tenants'' custom roles are not');
select is((select count(*)::int from public.tenants) + (select count(*)::int from public.memberships), 0, 'an outsider sees no tenants or memberships');

-- Persona: signed-out visitor (anon) ------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$select count(*) from public.tenants$$, '42501', null, 'AC-002-06: anon cannot read tenants');
select throws_ok($$select count(*) from public.profiles$$, '42501', null, 'AC-002-06: anon cannot read profiles');

reset role;
select * from finish();
rollback;
