-- FEAT-013: customers table RLS and RPCs (search_customers, create_customer, update_customer,
-- set_customer_status, anonymise_customer, export_customers). Allow and deny per role, cross-tenant,
-- minimal-search columns, duplicates (D13-1), erasure, export audit and rate limits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(98);

-- Fixtures ----------------------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('e1000000-0000-0000-0000-000000000001', 'admin.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000002', 'manager.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000003', 'recep.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000004', 'cashier.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000005', 'provider.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000006', 'booking.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000007', 'admin.y@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000008', 'recep2.x@cust.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000009', 'enrolled.x@cust.test', 'authenticated', 'authenticated');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('e5000000-0000-0000-0000-000000000009', 'e1000000-0000-0000-0000-000000000009', 'Test authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
insert into public.tenants (id, slug, name, industry, status) values
  ('e2000000-0000-0000-0000-00000000000a', 'cust-x', 'Customers X', 'Dental Clinic', 'active'),
  ('e2000000-0000-0000-0000-00000000000b', 'cust-y', 'Customers Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('e3000000-0000-0000-0000-0000000000a1', 'e2000000-0000-0000-0000-00000000000a', 'X One', 'Lahore'),
  ('e3000000-0000-0000-0000-0000000000a2', 'e2000000-0000-0000-0000-00000000000a', 'X Two', 'Lahore'),
  ('e3000000-0000-0000-0000-0000000000b1', 'e2000000-0000-0000-0000-00000000000b', 'Y One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id)
select ('e4000000-0000-0000-0000-00000000000' || n)::uuid,
       case when n = 7 then 'e2000000-0000-0000-0000-00000000000b' else 'e2000000-0000-0000-0000-00000000000a' end::uuid,
       ('e1000000-0000-0000-0000-00000000000' || n)::uuid
  from generate_series(1, 9) n;
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('e4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('e4000000-0000-0000-0000-000000000002', 'branch_manager', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000003', 'receptionist', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000004', 'cashier', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000005', 'service_provider', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000006', 'mobile_booking_agent', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000007', 'business_admin', null),
               ('e4000000-0000-0000-0000-000000000008', 'receptionist', 'e3000000-0000-0000-0000-0000000000a2'),
               ('e4000000-0000-0000-0000-000000000009', 'receptionist', 'e3000000-0000-0000-0000-0000000000a1')) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

insert into public.customers (id, tenant_id, full_name, phone_e164, email, notes, preferred_branch_id, status, archived_at) values
  ('e6000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-00000000000a', 'Ali Raza', '+923001110001', 'ali@example.test', 'Prefers afternoons', 'e3000000-0000-0000-0000-0000000000a2', 'active', null),
  ('e6000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-00000000000a', 'Ayesha Tariq', '+923001110001', null, null, null, 'active', null),
  ('e6000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-00000000000a', 'Saad Ahmed', '+923001110003', null, null, null, 'archived', now()),
  ('e6000000-0000-0000-0000-000000000009', 'e2000000-0000-0000-0000-00000000000b', 'Ali Raza', '+923001110001', null, 'Y business note', null, 'active', null);
insert into public.customers (tenant_id, full_name, phone_e164)
select 'e2000000-0000-0000-0000-00000000000a', 'Bulk Customer ' || n, '+92300222' || lpad(n::text, 4, '0')
  from generate_series(1, 25) n;

create function pg_temp.as_user(p_sub text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- Audit rows are only visible to audit.view holders; the test reads them through a temp view owned by
-- the test runner.
create temporary view audit_log as select * from public.audit_events;
grant select on audit_log to authenticated;
create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;

-- Schema guard rails ------------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.customers'::regclass), 'RLS is enabled on customers');
select is((select array_agg(privilege_type::text order by privilege_type) from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'customers' and grantee = 'authenticated'),
  array['SELECT'], 'authenticated has SELECT only on customers (writes go through the RPCs)');
select is(pg_get_function_result('public.search_customers(uuid,text)'::regprocedure),
  'TABLE(id uuid, full_name text, phone_masked text)', 'minimal search returns exactly id, name and masked phone');
select throws_ok($$insert into public.customers (tenant_id, full_name, phone_e164) values ('e2000000-0000-0000-0000-00000000000a', 'Ali Raza', '+923001110001')$$,
  '23505', null, 'D13-1: the same name on the same number is one customer (unique index)');
select lives_ok($$insert into public.customers (tenant_id, full_name, phone_e164) values ('e2000000-0000-0000-0000-00000000000a', 'Hamza Ashraf', '+923001110001')$$,
  'BR-CU-01: another person may share the number (family phone)');
select throws_ok($$insert into public.customers (tenant_id, full_name, phone_e164, preferred_branch_id) values ('e2000000-0000-0000-0000-00000000000a', 'Wrong Branch', '+923009990001', 'e3000000-0000-0000-0000-0000000000b1')$$,
  '23503', null, 'composite FK: the preferred branch must belong to the same business');
select is(private.normalize_pk_phone('+92 0300-1234567'), '+923001234567', 'BR-CU-02: +92 0300… normalises to E.164');
select is(private.normalize_pk_phone('+1 212 555 0100'), null, 'foreign numbers are refused');
select is(private.normalize_pk_phone('+1 2345'), null, 'non-+92 international numbers are refused explicitly');
select is(private.normalize_pk_phone('92 42 1234567'), private.normalize_pk_phone('+92 42 1234567'), 'm2: bare 92… and +92… agree');
select is(private.normalize_pk_phone('030012345'), null, 'm2: mobiles need exactly 10 national digits');
select is(private.normalize_pk_phone('٠٣٠٠١٢٣٤٥٦٧'), '+923001234567', 'm2: Arabic-Indic digits are accepted');
select throws_ok($$insert into public.customers (tenant_id, full_name, phone_e164) values ('e2000000-0000-0000-0000-00000000000a', E'Ali\u200BRaza', '+923001110001')$$,
  '23514', null, 'm1: zero-width characters cannot slip past the same-name rule');

-- Reads (RLS) --------------------------------------------------------------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.customers), 29, 'Business Admin sees every customer of their business, archived included');
select is((select count(*)::int from public.customers where tenant_id = 'e2000000-0000-0000-0000-00000000000b'), 0,
  'cross-tenant: Business Admin of X sees no customer of Y');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.customers), 29, 'Receptionist (branch-scoped customer.view) sees the business-wide directory');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000008');
select is((select full_name from public.customers where id = 'e6000000-0000-0000-0000-000000000001'), 'Ali Raza',
  'customers are not split by branch: a receptionist of another branch sees the same record');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000004');
select is((select notes from public.customers where id = 'e6000000-0000-0000-0000-000000000001'), 'Prefers afternoons', 'Cashier (customer.view) sees the full profile');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000006');
select is((select count(*)::int from public.customers), 0, 'Mobile Booking Agent (no customer.view) reads no customer rows');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.customers), 0, 'Service Provider has no customer.view until FEAT-014 adds "own" customers');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000007');
select is((select array_agg(full_name) from public.customers), array['Ali Raza'], 'cross-tenant: Business Admin of Y sees only Y''s customer');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000009');
select is((select count(*)::int from public.customers), 0, 'restrictive MFA policy: an enrolled person at aal1 sees no customers');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000009', 'aal2');
select is((select count(*)::int from public.customers), 29, 'the same person sees them after the second step (aal2)');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
select throws_ok($$update public.customers set full_name = 'Changed' where id = 'e6000000-0000-0000-0000-000000000001'$$, '42501', null,
  'no direct UPDATE privilege (RPC only)');
select throws_ok($$delete from public.customers where id = 'e6000000-0000-0000-0000-000000000001'$$, '42501', null,
  'no direct DELETE privilege: customers are archived or anonymised');

-- Minimal search (BR-CU-04) -------------------------------------------------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000006');
select is((select array_agg(full_name || '|' || phone_masked order by full_name) from public.search_customers('e2000000-0000-0000-0000-00000000000a', '0300 1110001')),
  array['Ali Raza|0300 *******', 'Ayesha Tariq|0300 *******', 'Hamza Ashraf|0300 *******'],
  'Mobile Booking Agent: exact phone search returns everyone on a shared number, phone masked');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '+92 300 222')$$, 'P0001', 'phone_incomplete',
  'B1: no prefix phone search: only a complete number is matched');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '0092')$$, 'P0001', 'phone_incomplete',
  'B1: "0092" (no national digits) is refused');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '+9230')$$, 'P0001', 'phone_incomplete',
  'B1: "+9230" is refused');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '00923')$$, 'P0001', 'phone_incomplete',
  'B1: "00923" is refused');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '0300111000')$$, 'P0001', 'phone_incomplete',
  'B1: a 9-digit mobile prefix cannot be used to rebuild numbers digit by digit');
select is((select array_agg(distinct phone_masked) from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'Bulk')), array['0300 *******'],
  'B1: name results show only the first four digits of the phone');
select is((select count(*)::int from public.search_customers('e2000000-0000-0000-0000-00000000000a', '03001110003')), 0,
  'archived customers are not offered for booking');
select is((select array_agg(full_name order by full_name) from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'tar')),
  array['Ayesha Tariq'], 'name search matches the start of any word');
select is((select count(*)::int from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'ali%')), 1,
  'LIKE wildcards in the query are ignored (ali% searches for "ali")');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', '030')$$, 'P0001', 'phone_incomplete',
  'a phone search needs the full number');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'a')$$, 'P0001', 'query_too_short',
  'a name search needs at least 2 letters');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000b', '0300 1110001')$$, 'P0001', 'forbidden',
  'cross-tenant: searching another business is refused');
select ok((select count(*) = 5 and bool_and(metadata ? 'mode' and metadata ? 'results' and not metadata ? 'query')
             from audit_log where action = 'customer.searched' and actor_user_id = 'e1000000-0000-0000-0000-000000000006'),
  'every search is audited with mode and result count but without the query text');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'Ali')), 1,
  'Service Provider holds customer.search_minimal (booking) and can search');
reset role;
insert into private.rate_limits (key, window_start, count)
values ('customer.search.m:e1000000-0000-0000-0000-000000000005', to_timestamp(floor(extract(epoch from now()) / 60) * 60), 30)
on conflict (key, window_start) do update set count = 30;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'Ali')$$, 'P0001', 'rate_limited',
  'search is rate-limited (30 per minute per user)');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000009');
select throws_ok($$select * from public.search_customers('e2000000-0000-0000-0000-00000000000a', 'Ali')$$, 'P0001', 'forbidden',
  'an enrolled person at aal1 cannot search');

-- Create ---------------------------------------------------------------------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
insert into ids select 'new', (public.create_customer('e2000000-0000-0000-0000-00000000000a', '  Maha   Zafar ', '0321-4445566', 'Maha@Example.TEST',
  'vip', array['Referral', ' Referral ', 'Corporate'], 'Likes morning slots', true, 'e3000000-0000-0000-0000-0000000000a2') -> 'customer' ->> 'id')::uuid;
select is((select row(full_name, phone_e164, email::text, segment, tags, marketing_opt_in, marketing_opt_in_at is not null, created_by)::text
             from public.customers where id = (select id from ids where k = 'new')),
  '("Maha Zafar",+923214445566,maha@example.test,vip,"{Referral,Corporate}",t,t,e1000000-0000-0000-0000-000000000003)',
  'Receptionist creates a customer: name trimmed, phone normalised, email lower-cased, tags de-duplicated, consent time stamped');
select ok((select metadata = '{"mode": "full", "shared_phone": false, "marketing_opt_in": true}'::jsonb
             from audit_log where action = 'customer.created' and resource_id = (select id::text from ids where k = 'new')),
  'customer.created is audited without personal data');
select is(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'maha zafar', '+92 321 4445566') ->> 'status', 'duplicate',
  'D13-1: same name and number is reported as an existing customer');
select is(jsonb_array_length(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'maha zafar', '+92 321 4445566') -> 'matches'), 1,
  'the duplicate answer links the existing record');
select is(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Zoya Rehman', '03214445566') ->> 'status', 'phone_in_use',
  'another person on a known number needs confirmation');
select is((select count(*)::int from public.customers where full_name = 'Zoya Rehman'), 0, 'nothing is saved until confirmed');
select is(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Zoya Rehman', '03214445566', p_confirm_shared_phone => true) ->> 'status', 'created',
  'BR-CU-01: confirmed, a family member gets a separate record on the shared number');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Bad Phone', '12345')$$, 'P0001', 'invalid_phone',
  'invalid phone numbers are refused');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Bad Email', '03001234500', 'not-an-email')$$, 'P0001', 'invalid_email',
  'invalid email addresses are refused');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'X', '03001234500')$$, 'P0001', 'invalid_name',
  'names need at least 2 characters');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Other Branch', '03001234501', p_preferred_branch_id => 'e3000000-0000-0000-0000-0000000000b1')$$,
  'P0001', 'invalid_branch', 'a preferred branch of another business is refused');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Too Many Tags', '03001234502', p_tags => array['a','b','c','d','e','f','g','h','i','j','k'])$$,
  'P0001', 'invalid_tags', 'at most 10 tags');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000b', 'Cross Tenant', '03001234503')$$, 'P0001', 'forbidden',
  'cross-tenant: a receptionist of X cannot create customers in Y');

select pg_temp.as_user('e1000000-0000-0000-0000-000000000006');
select ok((select r ->> 'status' = 'created' and (r -> 'customer') ?& array['id', 'name', 'phone_masked']
             from (select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Areeba Anjum', '03335550001', 'areeba@example.test', p_marketing_opt_in => false) as r) x),
  'Mobile Booking Agent creates a customer inline (minimal fields) and gets id, name and masked phone back');
select is((public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Areeba Anjum', '03335550001') -> 'customer'), null,
  'the duplicate answer never returns a customer body');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'With Notes', '03335550002', p_notes => 'secret')$$, 'P0001', 'minimal_fields_only',
  '"minimal" creators cannot set notes, tags, segment or branch');
select is((select metadata ->> 'mode' from audit_log where action = 'customer.created' and actor_user_id = 'e1000000-0000-0000-0000-000000000006'), 'minimal',
  'minimal creations are audited as such');
select is(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Saad Ahmed', '03001110003'), '{"status": "duplicate", "matches": []}'::jsonb,
  'M2: archived records are not revealed to booking-only roles');
select ok((select not bool_or(m ? 'status') and count(*) = 3 from jsonb_array_elements(public.create_customer('e2000000-0000-0000-0000-00000000000a', 'New Family', '03001110001') -> 'matches') m),
  'M2: shared-number answers to booking-only roles list active people without status');
select ok((select count(*) >= 2 and bool_and(metadata ? 'outcome' and metadata ? 'matches' and not metadata ? 'name')
             from audit_log where action = 'customer.create_matched' and actor_user_id = 'e1000000-0000-0000-0000-000000000006'),
  'M2: duplicate answers are audited (outcome and count only)');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', E'Zero\u200BWidth', '03335550009')$$, 'P0001', 'invalid_name',
  'm1: invisible characters are refused in names');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000005');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Provider Made', '03335550003')$$, 'P0001', 'forbidden',
  'Service Provider has no customer.create');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.create_customer('e2000000-0000-0000-0000-00000000000a', 'Cashier Made', '03335550004')$$, 'P0001', 'forbidden',
  'Cashier has no customer.create');

-- Update -----------------------------------------------------------------------------------------------
select throws_ok($$select public.update_customer('e6000000-0000-0000-0000-000000000001', 1, 'Ali Raza', '03001110001', null, 'vip', '{}', null, false, null)$$,
  'P0001', 'forbidden', 'Cashier (view only) cannot edit');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000007');
select throws_ok($$select public.update_customer('e6000000-0000-0000-0000-000000000001', 1, 'Ali Raza', '03001110001', null, 'vip', '{}', null, false, null)$$,
  'P0001', 'forbidden', 'cross-tenant: Business Admin of Y cannot edit X''s customer');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.update_customer('e6000000-0000-0000-0000-000000000001', 7, 'Ali Raza', '03001110001', null, 'vip', '{}', null, false, null)$$,
  'P0001', 'customer_version_conflict', 'a stale version is refused');
select is(public.update_customer('e6000000-0000-0000-0000-000000000001', 1, 'Ali Raza', '0300 1110001', 'ali@example.test', 'vip', array['Family plan'],
  'Prefers afternoons', true, 'e3000000-0000-0000-0000-0000000000a2') ->> 'status', 'updated', 'Receptionist edits a customer');
select is((select row(segment, tags, marketing_opt_in, marketing_opt_in_at is not null, version, updated_by)::text from public.customers where id = 'e6000000-0000-0000-0000-000000000001'),
  '(vip,"{""Family plan""}",t,t,2,e1000000-0000-0000-0000-000000000003)', 'changes saved, consent time stamped, version incremented');
select is((select metadata from audit_log where action = 'customer.updated' and resource_id = 'e6000000-0000-0000-0000-000000000001'),
  '{"fields": ["segment", "tags", "marketing_opt_in"], "marketing_opt_in": true}'::jsonb, 'customer.updated lists changed fields, not values');
select is(public.update_customer('e6000000-0000-0000-0000-000000000001', 2, 'Ayesha Tariq', '0300 1110001', null, 'vip', '{}', null, false, null) ->> 'status', 'duplicate',
  'renaming onto another person on the same number is refused as a duplicate');
select is(public.update_customer('e6000000-0000-0000-0000-000000000001', 2, 'Ali Raza', '0321 4445566', 'ali@example.test', 'vip', array['Family plan'], 'Prefers afternoons', true, 'e3000000-0000-0000-0000-0000000000a2') ->> 'status',
  'phone_in_use', 'moving to a number someone else uses needs confirmation');
select is(public.update_customer('e6000000-0000-0000-0000-000000000001', 2, 'Ali Raza', '0300 1110001', 'ali@example.test', 'vip', array['Family plan'], 'Prefers afternoons', false, 'e3000000-0000-0000-0000-0000000000a2') ->> 'status',
  'updated', 'opting out');
select is((select marketing_opt_in_at from public.customers where id = 'e6000000-0000-0000-0000-000000000001'), null, 'BR-CU-03: opting out clears the consent time');

-- Archive / restore ----------------------------------------------------------------------------------
select is(public.set_customer_status('e6000000-0000-0000-0000-000000000002', 'archived', 1) ->> 'status', 'archived', 'Receptionist archives a customer');
select throws_ok($$select public.update_customer('e6000000-0000-0000-0000-000000000002', 2, 'Ayesha Tariq', '03001110001', null, 'standard', '{}', null, false, null)$$,
  'P0001', 'customer_archived', 'archived customers must be restored before editing');
select is(public.set_customer_status('e6000000-0000-0000-0000-000000000002', 'active', 2) ->> 'status', 'active', 'and restores it');
select is((select array_agg(action order by id) from audit_log where resource_id = 'e6000000-0000-0000-0000-000000000002'),
  array['customer.archived', 'customer.restored'], 'archive and restore are audited');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000006');
select throws_ok($$select public.set_customer_status('e6000000-0000-0000-0000-000000000002', 'archived', 3)$$, 'P0001', 'forbidden',
  'Mobile Booking Agent cannot archive');

-- Erasure (customer.delete) ------------------------------------------------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.anonymise_customer('e6000000-0000-0000-0000-000000000002', 3)$$, 'P0001', 'forbidden',
  'Receptionist has no customer.delete');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.anonymise_customer('e6000000-0000-0000-0000-000000000002', 3)$$, 'P0001', 'mfa_required',
  'Business Admin needs an aal2 session to erase, even with the D-07 setting off');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001', 'aal2');
select is(public.anonymise_customer('e6000000-0000-0000-0000-000000000002', 3) ->> 'status', 'anonymised', 'Business Admin (aal2) erases a customer');
select is((select row(full_name, phone_e164, email, notes, tags, marketing_opt_in, status, anonymised_at is not null)::text
             from public.customers where id = 'e6000000-0000-0000-0000-000000000002'),
  '("Anonymised customer",,,,{},f,anonymised,t)', 'every personal field is removed; the id stays for history');
select ok((select metadata = '{"previous_status": "active"}'::jsonb from audit_log
            where action = 'customer.anonymised' and resource_id = 'e6000000-0000-0000-0000-000000000002'),
  'erasure is audited without personal data');
select throws_ok($$select public.anonymise_customer('e6000000-0000-0000-0000-000000000002', 4)$$, 'P0001', 'customer_anonymised',
  'an anonymised record cannot be erased or changed again');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000007', 'aal2');
select throws_ok($$select public.anonymise_customer('e6000000-0000-0000-0000-000000000001', 3)$$, 'P0001', 'forbidden',
  'cross-tenant: Business Admin of Y cannot erase X''s customer');

-- Export (customer.export) ---------------------------------------------------------------------------
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
select throws_ok($$select * from public.export_customers('e2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden',
  'Receptionist has no customer.export');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.export_customers('e2000000-0000-0000-0000-00000000000a') -> 'rows'), 30,
  'Business Admin exports active customers (anonymised and archived excluded)');
select is(jsonb_array_length(public.export_customers('e2000000-0000-0000-0000-00000000000a', true) -> 'rows'), 31,
  'archived customers on request; anonymised never');
select is((select array_agg(metadata ->> 'rows' order by id) from audit_log where action = 'customer.exported' and actor_user_id = 'e1000000-0000-0000-0000-000000000001'),
  array['30', '31'], 'each export is audited with its row count');
select is((select r ->> 'phone_e164' from jsonb_array_elements(public.export_customers('e2000000-0000-0000-0000-00000000000a') -> 'rows') r where r ->> 'full_name' = 'Ali Raza'),
  '+923001110001', 'm5: export carries the full phone number');
select pg_temp.as_user('e1000000-0000-0000-0000-000000000002');
select is(jsonb_array_length(public.export_customers('e2000000-0000-0000-0000-00000000000a') -> 'rows'), 30,
  'Branch Manager (branch-scoped customer.export) exports the business''s customers (PERMISSIONS.md §2)');
reset role;
update private.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';
select pg_temp.as_user('e1000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok($$select * from public.export_customers('e2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'forbidden',
  'D-07: export is high privilege, refused at aal1 when admin MFA is required');
reset role;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$select * from public.export_customers('e2000000-0000-0000-0000-00000000000a')$$, 'fourth export this hour');
select lives_ok($$select * from public.export_customers('e2000000-0000-0000-0000-00000000000a')$$, 'fifth export');
select throws_ok($$select * from public.export_customers('e2000000-0000-0000-0000-00000000000a')$$, 'P0001', 'rate_limited',
  'export is limited to 5 per hour per user and business');

-- M1: more than PostgREST's max_rows (1000) comes back in one value
reset role;
insert into public.customers (tenant_id, full_name, phone_e164)
select 'e2000000-0000-0000-0000-00000000000b', 'Export Bulk ' || n, '+92311' || lpad(n::text, 7, '0') from generate_series(1, 1500) n;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000007');
set local role authenticated;
select is((select row(jsonb_array_length(e -> 'rows'), e ->> 'truncated')::text from public.export_customers('e2000000-0000-0000-0000-00000000000b') e),
  '(1501,false)', 'M1: an export of 1,501 customers returns every row in one jsonb value');

select * from finish();
rollback;
