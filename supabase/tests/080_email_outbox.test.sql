-- FEAT-007: email outbox, delivery events, suppression list (privileges, RLS, enqueue, claim, retries,
-- webhook status transitions, suppression, retention). Concurrent SKIP LOCKED claims need two sessions
-- and are covered by tests/e2e/email.spec.ts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(72);

-- Fixtures: business X (admin, branch manager), business Y (admin) ------------------------------------
insert into auth.users (id, email, aud, role) values
  ('e1000000-0000-0000-0000-000000000001', 'admin.x@email.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000002', 'manager.x@email.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-0000-0000-000000000003', 'admin.y@email.test', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('e2000000-0000-0000-0000-00000000000a', 'email-x', 'Email X', 'Dental Clinic', 'active'),
  ('e2000000-0000-0000-0000-00000000000b', 'email-y', 'Email Y', 'Dental Clinic', 'active');
insert into public.branches (id, tenant_id, name, city) values
  ('e3000000-0000-0000-0000-0000000000a1', 'e2000000-0000-0000-0000-00000000000a', 'X One', 'Lahore');
insert into public.memberships (id, tenant_id, user_id) values
  ('e4000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000001'),
  ('e4000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000002'),
  ('e4000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000003');
insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
select m.tenant_id, m.id, r.id, x.branch_id::uuid
  from (values ('e4000000-0000-0000-0000-000000000001', 'business_admin', null),
               ('e4000000-0000-0000-0000-000000000002', 'branch_manager', 'e3000000-0000-0000-0000-0000000000a1'),
               ('e4000000-0000-0000-0000-000000000003', 'business_admin', null)) x(membership_id, role_key, branch_id)
  join public.memberships m on m.id = x.membership_id::uuid
  join public.roles r on r.tenant_id is null and r.key = x.role_key;
update private.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required';

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated, service_role, anon;

create function pg_temp.as_user(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.msg(p_key text) returns uuid language sql as $$ select id from ids where k = p_key $$;
grant execute on function pg_temp.msg(text) to authenticated, service_role, anon;

-- Privileges: no API role except service_role can touch the outbox -----------------------------------
select is(
  (select array_agg(p.oid::regprocedure::text order by 1) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.proname like 'email\_%'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  null::text[], 'no email function is executable by anon or authenticated');
select ok((select bool_and(has_function_privilege('service_role', p.oid, 'execute'))
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'email\_%'), 'every public email function is executable by service_role');
select ok((select bool_and(prosecdef and 'search_path=""' = any (proconfig)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'email\_%'), 'public email functions are SECURITY DEFINER with an empty search_path');
select is(
  (select array_agg(t || ':' || priv order by 1) from
     unnest(array['public.email_messages', 'public.email_events', 'public.email_suppressions', 'private.email_payloads']) t,
     unnest(array['insert', 'update', 'delete']) priv,
     unnest(array['anon', 'authenticated']) r
    where has_table_privilege(r, t, priv)),
  null::text[], 'anon and authenticated have no write privilege on email tables');
select ok(not has_table_privilege('anon', 'public.email_messages', 'select')
          and not has_table_privilege('authenticated', 'public.email_events', 'select')
          and not has_table_privilege('authenticated', 'public.email_suppressions', 'select')
          and not has_table_privilege('authenticated', 'private.email_payloads', 'select')
          and not has_table_privilege('service_role', 'private.email_payloads', 'select'),
  'only email_messages is readable by authenticated; payloads are readable by no API role');
select ok((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.email_messages'::regclass, 'public.email_events'::regclass,
                          'public.email_suppressions'::regclass, 'private.email_payloads'::regclass)),
  'RLS is enabled on every email table');

-- Enqueue ----------------------------------------------------------------------------------------
set local role service_role;
insert into ids values ('a', public.email_enqueue('system_notice', '  QA.One@Email.TEST ', '{"heading":"Hello","message":"One"}', 'test:a:0001'));
select is((select recipient_email::text || '|' || status || '|' || attempts from public.email_messages where id = pg_temp.msg('a')),
  'qa.one@email.test|queued|0', 'enqueue stores a normalised recipient, queued, no attempts');
select is(public.email_enqueue('system_notice', 'qa.one@email.test', '{"heading":"Other","message":"Two"}', 'test:a:0001'),
  pg_temp.msg('a'), 'enqueue is idempotent on the key (same message returned)');
select is((select count(*)::int from public.email_messages where idempotency_key = 'test:a:0001'), 1, 'the repeated enqueue added no row');
select throws_ok($$select public.email_enqueue('system_notice', 'someone.else@email.test', '{}', 'test:a:0001')$$,
  'P0001', 'idempotency_conflict', 'the same key for another recipient is refused');
select throws_ok($$select public.email_enqueue('system_notice', E'qa@email.test\r\nBcc: victim@email.test', '{}', 'test:bad:0001')$$,
  'P0001', 'invalid_recipient', 'CR/LF header injection in the recipient is refused');
select throws_ok($$select public.email_enqueue('system_notice', 'not-an-address', '{}', 'test:bad:0002')$$,
  'P0001', 'invalid_recipient', 'malformed recipients are refused');
select throws_ok($$select public.email_enqueue('password_dump', 'qa@email.test', '{}', 'test:bad:0003')$$,
  'P0001', 'unknown_template', 'unknown templates are refused');
select throws_ok($$select public.email_enqueue('system_notice', 'qa@email.test', '[1,2]', 'test:bad:0004')$$,
  'P0001', 'invalid_variables', 'variables must be a JSON object');
select throws_ok($$select public.email_enqueue('system_notice', 'qa@email.test', '{}', 'short')$$,
  'P0001', 'invalid_idempotency_key', 'idempotency keys need at least 8 characters');
select throws_ok($$select * from private.email_payloads$$, '42501', null, 'service_role cannot read stored variables directly');

-- Claim ------------------------------------------------------------------------------------------
insert into ids values ('later', public.email_enqueue('system_notice', 'later@email.test', '{"heading":"h","message":"m"}', 'test:later:01'));
reset role;
update public.email_messages set next_attempt_at = now() + interval '1 hour' where id = pg_temp.msg('later');
set local role service_role;
create temporary table claim1 on commit drop as select * from public.email_claim_batch(10, 60);
select is((select array_agg(id) from claim1), array[pg_temp.msg('a')], 'claim returns due messages only (not-yet-due one skipped)');
select is((select variables->>'message' || '|' || attempt from claim1), 'One|1', 'claim returns the stored variables and the attempt number');
select is((select status || '|' || attempts || '|' || (locked_until = now() + interval '60 seconds')::text from public.email_messages where id = pg_temp.msg('a')),
  'processing|1|true', 'claimed message is leased (processing, attempts + 1, locked_until)');
select is((select count(*)::int from public.email_claim_batch(10, 60)), 0, 'a message under a valid lease is not claimed again');

-- Retries and backoff -------------------------------------------------------------------------------
select is(public.email_mark_failed(pg_temp.msg('a'), 7, 'late worker', false), 'stale', 'a result for a lease no longer held is ignored');
select is(public.email_mark_failed(pg_temp.msg('a'), 1, E'resend_http_503:\nservice down', false), 'queued', 'a transient error requeues');
select is((select row(status, next_attempt_at - now(), last_error, locked_until)::text from public.email_messages where id = pg_temp.msg('a')),
  '(queued,00:01:00,"resend_http_503: service down",)', 'first retry waits 1 minute; the error is stored without control characters');
reset role;
select is((select array_agg(private.email_backoff(n) order by n)::text from generate_series(1, 5) n),
  '{00:01:00,00:05:00,00:30:00,02:00:00,06:00:00}', 'backoff schedule is 1 m, 5 m, 30 m, 2 h, 6 h');
update public.email_messages set attempts = 5, status = 'processing', locked_until = now() + interval '1 minute' where id = pg_temp.msg('a');
set local role service_role;
select is(public.email_mark_failed(pg_temp.msg('a'), 5, 'resend_http_500', false), 'queued', 'attempt 5 still retries');
reset role;
select is((select next_attempt_at - now() from public.email_messages where id = pg_temp.msg('a')), interval '6 hours', 'the fifth retry waits 6 hours');
update public.email_messages set attempts = 6, status = 'processing', locked_until = now() + interval '1 minute' where id = pg_temp.msg('a');
set local role service_role;
select is(public.email_mark_failed(pg_temp.msg('a'), 6, 'resend_http_500', false), 'failed', 'a transient error on the 6th attempt is terminal');
reset role;
select is((select status || '|' || (failed_at is not null)::text from public.email_messages where id = pg_temp.msg('a')), 'failed|true', 'terminal failure is recorded');
select is((select count(*)::int from private.email_payloads where message_id = pg_temp.msg('a')), 0, 'variables are deleted on terminal failure');
select is((select count(*)::int from public.audit_events where action = 'email.delivery.failed' and resource_id = pg_temp.msg('a')::text and outcome = 'failure'),
  1, 'terminal failure is audited');

set local role service_role;
insert into ids values ('perm', public.email_enqueue('system_notice', 'perm@email.test', '{"heading":"h","message":"m"}', 'test:perm:01'));
select is((select count(*)::int from public.email_claim_batch(1, 60)), 1, 'claim honours the batch limit');
reset role;
select is((select status from public.email_messages where id = pg_temp.msg('perm')), 'processing', 'the limited claim took the due message');
set local role service_role;
select is(public.email_mark_failed(pg_temp.msg('perm'), 1, 'resend_http_422: validation_error', true), 'failed', 'a permanent error fails without retry');

-- Expired leases ------------------------------------------------------------------------------------
insert into ids values ('lease', public.email_enqueue('system_notice', 'lease@email.test', '{"heading":"h","message":"m"}', 'test:lease:01'));
reset role;
update public.email_messages set next_attempt_at = now() + interval '1 hour' where id = pg_temp.msg('later');
set local role service_role;
select is((select attempt from public.email_claim_batch(10, 60) where id = pg_temp.msg('lease')), 1, 'lease message claimed');
reset role;
update public.email_messages set locked_until = now() - interval '1 second' where id = pg_temp.msg('lease');
set local role service_role;
select is((select attempt from public.email_claim_batch(10, 60) where id = pg_temp.msg('lease')), 2, 'an expired lease (crashed worker) is reclaimed as the next attempt');
select is(public.email_mark_sent(pg_temp.msg('lease'), 1, 'resend', 're_old'), false, 'the crashed worker''s late success cannot overwrite the new lease');
reset role;
update public.email_messages set attempts = 6, locked_until = now() - interval '1 second' where id = pg_temp.msg('lease');
set local role service_role;
create temporary table claim_expired on commit drop as select * from public.email_claim_batch(10, 60);
reset role;
select is((select status || '|' || last_error from public.email_messages where id = pg_temp.msg('lease')), 'failed|lease_expired',
  'an expired lease without attempts left becomes a terminal failure');

-- Sent and webhook status transitions ---------------------------------------------------------------
set local role service_role;
insert into ids values ('w', public.email_enqueue('system_notice', 'web@email.test', '{"heading":"h","message":"m"}', 'test:web:0001'));
create temporary table claim2 on commit drop as select * from public.email_claim_batch(10, 60);
select is(public.email_mark_sent(pg_temp.msg('w'), 1, 'resend', 're_web_1'), true, 'provider acceptance is recorded');
reset role;
select is((select row(status, provider, provider_message_id, sent_at is not null, locked_until)::text from public.email_messages where id = pg_temp.msg('w')),
  '(sent,resend,re_web_1,t,)', 'sent = accepted by the provider (not delivered)');
select is((select count(*)::int from private.email_payloads where message_id = pg_temp.msg('w')), 0, 'variables are deleted once sent');
set local role service_role;
select is(public.email_record_event('msg_w1', 'email.delivered', now(), 're_web_1'), 'recorded', 'delivered event recorded');
reset role;
select is((select status || '|' || (delivered_at is not null)::text from public.email_messages where id = pg_temp.msg('w')), 'delivered|true', 'email.delivered → delivered');
set local role service_role;
select is(public.email_record_event('msg_w1', 'email.delivered', now(), 're_web_1'), 'duplicate', 'a replayed svix-id is ignored');
select is(public.email_record_event('msg_w2', 'email.delivery_delayed', now(), 're_web_1'), 'recorded', 'late delayed event stored');
select is(public.email_record_event('msg_w3', 'email.opened', now(), 're_web_1'), 'recorded', 'untracked event types are stored');
reset role;
select is((select status from public.email_messages where id = pg_temp.msg('w')), 'delivered', 'a late lower-ranked event does not move the status back');
select is((select count(*)::int from public.email_events where message_id = pg_temp.msg('w')), 3, 'each distinct event is stored once');
set local role service_role;
select is(public.email_record_event('msg_w4', 'email.complained', now(), 're_web_1'), 'recorded', 'complaint recorded');
reset role;
select is((select m.status || '|' || s.reason from public.email_messages m join public.email_suppressions s on s.email = m.recipient_email
            where m.id = pg_temp.msg('w') and s.lifted_at is null), 'complained|complained', 'email.complained → complained + suppression');
set local role service_role;
select throws_ok($$select public.email_record_event('msg_bad', 'DROP TABLE', now(), 're_x')$$, 'P0001', 'invalid_event', 'malformed event types are refused');

-- Bounces: hard bounce suppresses, transient does not; events before mark_sent are applied ------------
insert into ids values ('b', public.email_enqueue('system_notice', 'bounce@email.test', '{"heading":"h","message":"m"}', 'test:bounce:01'));
insert into ids values ('t', public.email_enqueue('system_notice', 'soft@email.test', '{"heading":"h","message":"m"}', 'test:soft:0001'));
create temporary table claim3 on commit drop as select * from public.email_claim_batch(10, 60);
select is(public.email_record_event('msg_b1', 'email.bounced', now(), 're_bounce', 'bounce@email.test', 'Permanent'), 'unmatched',
  'an event that arrives before the worker recorded the provider id is stored unmatched');
select is(public.email_mark_sent(pg_temp.msg('b'), 1, 'resend', 're_bounce'), true, 'worker records acceptance afterwards');
select is(public.email_mark_sent(pg_temp.msg('t'), 1, 'resend', 're_soft'), true, 'second message accepted');
select is(public.email_record_event('msg_t1', 'email.bounced', now(), 're_soft', null, 'Transient'), 'recorded', 'transient bounce recorded');
reset role;
select is((select status from public.email_messages where id = pg_temp.msg('b')), 'bounced', 'the early bounce event is applied when the provider id is recorded');
select is((select count(*)::int from public.email_suppressions where email = 'bounce@email.test' and reason = 'bounced' and lifted_at is null), 1,
  'a hard bounce suppresses the address');
select is((select count(*)::int from public.email_suppressions where email = 'soft@email.test'), 0, 'a transient bounce does not suppress');
set local role service_role;
select is(public.email_record_event('msg_u1', 'email.complained', now(), 're_not_ours', 'Auth.User@Email.test'), 'unmatched',
  'events for emails outside the outbox (e.g. Supabase Auth SMTP) are stored unmatched');
reset role;
select is((select count(*)::int from public.email_suppressions where email = 'auth.user@email.test'), 1, '... and still suppress the address');

-- Suppressed recipients are never sent ---------------------------------------------------------------
set local role service_role;
insert into ids values ('s1', public.email_enqueue('system_notice', 'BOUNCE@email.test', '{"heading":"h","message":"m"}', 'test:supp:001'));
insert into ids values ('s2', public.email_enqueue('system_notice', 'late.suppressed@email.test', '{"heading":"h","message":"m"}', 'test:supp:002'));
reset role;
select is((select status from public.email_messages where id = pg_temp.msg('s1')), 'suppressed', 'enqueueing to a suppressed address records it as suppressed');
select is((select count(*)::int from private.email_payloads where message_id = pg_temp.msg('s1')), 0, '... without storing variables');
insert into public.email_suppressions (email, reason, source) values ('late.suppressed@email.test', 'manual', 'admin');
set local role service_role;
select is((select count(*)::int from public.email_claim_batch(10, 60) where id = pg_temp.msg('s2')), 0, 'an address suppressed after enqueueing is not claimed');
reset role;
select is((select status from public.email_messages where id = pg_temp.msg('s2')), 'suppressed', '... and the message is marked suppressed');

-- RLS: invitation delivery status for business-wide user.view only (D7-6) -------------------------------
set local role service_role;
insert into ids values ('inv', public.email_enqueue('invitation', 'invitee@email.test', '{}', 'test:inv:0001', 'e2000000-0000-0000-0000-00000000000a'));
insert into ids values ('sys', public.email_enqueue('system_notice', 'notice@email.test', '{}', 'test:sys:0001', 'e2000000-0000-0000-0000-00000000000a'));
reset role;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select array_agg(type) from public.email_messages), array['invitation'], 'business admin sees only their business''s invitation emails');
select throws_ok($$update public.email_messages set status = 'delivered'$$, '42501', null, 'authenticated cannot update outbox rows');
select throws_ok($$select * from public.email_suppressions$$, '42501', null, 'authenticated cannot read the suppression list');
reset role;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.email_messages), 0, 'another business''s admin sees nothing (cross-tenant)');
reset role;
select pg_temp.as_user('e1000000-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.email_messages), 0, 'branch-scoped user.view does not see business invitation emails (D7-6)');
reset role;

-- Webhook rejection audit and retention ---------------------------------------------------------------
set local role service_role;
select is(public.email_webhook_rejected('invalid_signature'), true, 'a rejected webhook is audited');
select throws_ok($$select public.email_webhook_rejected('anything')$$, 'P0001', 'invalid_reason', 'only known rejection reasons are accepted');
reset role;
update public.email_messages set created_at = now() - interval '200 days' where id in (pg_temp.msg('w'), pg_temp.msg('later'));
set local role service_role;
select is(public.email_purge_expired(180), 1, 'retention purge deletes old final messages only (queued ones are kept)');
reset role;
select is((select count(*)::int from public.email_events where svix_id like 'msg_w%'), 0, 'events of purged messages are deleted with them');

select * from finish();
rollback;
