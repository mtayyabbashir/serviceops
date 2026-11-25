-- FEAT-007 Stage 8 review fixes (migration …_feat007_review_hardening.sql). The two-session race of
-- MJ-2 (advisory lock) is exercised in tests/e2e/email.spec.ts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (id, email, aud, role) values
  ('e5000000-0000-0000-0000-000000000001', 'admin.h@email.test', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('e6000000-0000-0000-0000-00000000000a', 'hard-x', 'Hard X', 'Dental Clinic', 'active'),
  ('e6000000-0000-0000-0000-00000000000b', 'hard-y', 'Hard Y', 'Dental Clinic', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('e7000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-00000000000a', 'e5000000-0000-0000-0000-000000000001');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'e6000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-000000000001', r.id
  from public.roles r where r.tenant_id is null and r.key = 'business_admin';
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated, service_role;
create function pg_temp.msg(p_key text) returns uuid language sql as $$ select id from ids where k = p_key $$;
grant execute on function pg_temp.msg(text) to authenticated, service_role;

-- New functions keep the privilege model -----------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.email_release_claim(uuid, integer)', 'execute')
          and not has_function_privilege('anon', 'public.email_erase_address(text, boolean)', 'execute')
          and not has_function_privilege('authenticated', 'public.email_erase_address(text, boolean)', 'execute')
          and has_function_privilege('service_role', 'public.email_release_claim(uuid, integer)', 'execute'),
  'new email functions are service_role only');

-- MN-1: tenant-aware idempotency ---------------------------------------------------------------------
set local role service_role;
insert into ids values ('t1', public.email_enqueue('invitation', 'inv@email.test', '{}', 'hard:inv:0001',
  'e6000000-0000-0000-0000-00000000000a', null, 'invitation', 'e8000000-0000-0000-0000-000000000001'));
select is(public.email_enqueue('invitation', 'inv@email.test', '{}', 'hard:inv:0001',
  'e6000000-0000-0000-0000-00000000000a', null, 'invitation', 'e8000000-0000-0000-0000-000000000001'),
  pg_temp.msg('t1'), 'the same key with the same tenant and record returns the same message');
select throws_ok($$select public.email_enqueue('invitation', 'inv@email.test', '{}', 'hard:inv:0001',
  'e6000000-0000-0000-0000-00000000000b', null, 'invitation', 'e8000000-0000-0000-0000-000000000001')$$,
  'P0001', 'idempotency_conflict', 'MN-1: the same key from another business is refused (no cross-tenant id)');
select throws_ok($$select public.email_enqueue('invitation', 'inv@email.test', '{}', 'hard:inv:0001',
  'e6000000-0000-0000-0000-00000000000a', null, 'invitation', 'e8000000-0000-0000-0000-000000000002')$$,
  'P0001', 'idempotency_conflict', 'MN-1: the same key for another related record is refused');
select throws_ok($$select public.email_enqueue('invitation', 'inv@email.test', '{}', 'hard:inv:0001')$$,
  'P0001', 'idempotency_conflict', 'MN-1: the same key without a tenant is refused');
reset role;

-- MN-5: column-level read access ----------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', 'e5000000-0000-0000-0000-000000000001',
  'role', 'authenticated', 'aal', 'aal1')::text, true);
set local role authenticated;
select is((select status || '|' || recipient_email from public.email_messages), 'queued|inv@email.test',
  'business admin reads the invitation status columns');
select throws_ok($$select idempotency_key from public.email_messages$$, '42501', null, 'MN-5: idempotency_key is not readable');
select throws_ok($$select last_error from public.email_messages$$, '42501', null, 'MN-5: last_error is not readable');
select throws_ok($$select provider_message_id from public.email_messages$$, '42501', null, 'MN-5: provider_message_id is not readable');
select throws_ok($$select * from public.email_messages$$, '42501', null, 'MN-5: select * is refused');
reset role;

-- MJ-1: release of unsent claims, and no resend after the 24 h idempotency window ----------------------
update public.email_messages set status = 'failed' where id = pg_temp.msg('t1');
set local role service_role;
insert into ids values ('r', public.email_enqueue('system_notice', 'release@email.test', '{"heading":"h","message":"m"}', 'hard:release:1'));
select is((select attempt from public.email_claim_batch(10, 60) where id = pg_temp.msg('r')), 1, 'claimed');
select is(public.email_release_claim(pg_temp.msg('r'), 9), false, 'release with a lost lease token is ignored');
select is(public.email_release_claim(pg_temp.msg('r'), 1), true, 'an unsent claim is released');
reset role;
select is((select status || '|' || attempts || '|' || coalesce(locked_until::text, 'null') from public.email_messages where id = pg_temp.msg('r')),
  'queued|0|null', 'released message is queued again without using an attempt');

set local role service_role;
insert into ids values ('old', public.email_enqueue('system_notice', 'old@email.test', '{"heading":"h","message":"m"}', 'hard:old:0001'));
create temporary table c1 on commit drop as select * from public.email_claim_batch(10, 60);
reset role;
update public.email_messages
   set last_attempt_at = now() - interval '24 hours', locked_until = now() - interval '1 second'
 where id = pg_temp.msg('old');
set local role service_role;
select is((select count(*)::int from public.email_claim_batch(10, 60) where id = pg_temp.msg('old')), 0,
  'MJ-1: an in-flight message older than 23 h is not sent again');
reset role;
select is((select status || '|' || last_error from public.email_messages where id = pg_temp.msg('old')),
  'failed|lease_expired_unknown', '... it fails as lease_expired_unknown');
select is((select count(*)::int from public.audit_events where action = 'email.delivery.failed'
            and resource_id = pg_temp.msg('old')::text and metadata->>'reason' = 'lease_expired_unknown'), 1, '... and is audited');

-- Nit: no claim without attempts left, even if a row is queued ------------------------------------------
update public.email_messages set status = 'queued', attempts = 6, next_attempt_at = now() - interval '1 minute', last_error = null
 where id = pg_temp.msg('r');
set local role service_role;
select is((select count(*)::int from public.email_claim_batch(10, 60) where id = pg_temp.msg('r')), 0,
  'a message without attempts left is never claimed');
reset role;

-- MJ-2 safety net: orphan events are linked by the worker ---------------------------------------------
set local role service_role;
insert into ids values ('o', public.email_enqueue('system_notice', 'orphan@email.test', '{"heading":"h","message":"m"}', 'hard:orphan:1'));
select is(public.email_record_event('msg_orphan', 'email.delivered', now(), 're_orphan'), 'unmatched', 'event stored before any match');
reset role;
-- Simulates the lost race: the provider id is recorded without attaching the event.
update public.email_messages set status = 'sent', provider = 'resend', provider_message_id = 're_orphan' where id = pg_temp.msg('o');
set local role service_role;
create temporary table c2 on commit drop as select * from public.email_claim_batch(10, 60);
reset role;
select is((select m.status || '|' || (e.message_id = m.id)::text from public.email_messages m join public.email_events e on e.svix_id = 'msg_orphan'
            where m.id = pg_temp.msg('o')), 'delivered|true', 'MJ-2: the worker links the orphan event and applies its status');

-- MN-6: erasure and retention of suppressions -----------------------------------------------------------
insert into public.email_suppressions (email, reason, source) values ('orphan@email.test', 'complained', 'webhook');
set local role service_role;
select is(public.email_erase_address(' Orphan@Email.test '), 1, 'MN-6: erasure deletes the address''s messages');
reset role;
select is((select count(*)::int from public.email_events where svix_id = 'msg_orphan'), 0, '... with their events');
select is((select count(*)::int from public.email_suppressions where email = 'orphan@email.test'), 1, '... and keeps the suppression by default');
set local role service_role;
select is(public.email_erase_address('orphan@email.test', false), 0, 'erasure can also remove the suppression');
reset role;
select is((select count(*)::int from public.email_suppressions where email = 'orphan@email.test'), 0, '... which is then gone');

insert into public.email_suppressions (email, reason, source, lifted_at) values
  ('lifted.old@email.test', 'manual', 'admin', now() - interval '200 days'),
  ('lifted.new@email.test', 'manual', 'admin', now() - interval '1 day');
set local role service_role;
create temporary table p1 on commit drop as select public.email_purge_expired(180) as n;
reset role;
select is((select array_agg(email::text order by email) from public.email_suppressions where email::text like 'lifted.%'),
  array['lifted.new@email.test'], 'MN-6: lifted suppressions are purged after the retention period');

select * from finish();
rollback;
