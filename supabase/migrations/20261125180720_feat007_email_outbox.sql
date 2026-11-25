-- FEAT-007 Email platform: transactional outbox, delivery events, suppression list
-- (docs/EMAIL_ARCHITECTURE.md §3–§6, docs/features/FEAT-007/TSD.md).
--
-- Security model
--  * The three public tables have RLS enabled and NO write privileges for anon/authenticated. The only
--    read path for signed-in users is delivery status of their business's invitation emails (D7-6).
--  * Template variables (which can hold an invitation link) live in private.email_payloads, a table in
--    the unexposed private schema, and are deleted as soon as a message reaches a final state (D7-3).
--  * Every function below is SECURITY DEFINER with search_path = '' and is executable ONLY by
--    service_role (the outbox worker and webhook route) or by other definer functions owned by postgres
--    (e.g. the FEAT-006 invitation RPC, which enqueues in its own transaction). None is an
--    authenticated RPC, so the reviewed list in 000_security_guards is unchanged.
--  * Errors use SQLSTATE P0001 with stable message keys.

-- Tables ------------------------------------------------------------------------------------------
create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants (id) on delete restrict,
  -- Template key. New templates are added here deliberately, together with their TypeScript template.
  type text not null check (type in ('system_notice', 'invitation')),
  template_version integer not null default 1 check (template_version between 1 and 1000),
  -- Caller-chosen key (e.g. "invitation:<id>:send:1"): enqueueing twice returns the same message.
  idempotency_key text not null unique
    check (length(idempotency_key) between 8 and 200 and idempotency_key !~ '[[:cntrl:][:space:]]'),
  recipient_email extensions.citext not null
    check (length(recipient_email) <= 254 and recipient_email::text ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'),
  recipient_user_id uuid references auth.users (id) on delete set null,
  related_type text check (related_type is null or related_type ~ '^[a-z_]{1,40}$'),
  related_id uuid,
  status text not null default 'queued' check (status in (
    'queued', 'processing', 'sent', 'delivered', 'delayed', 'bounced', 'complained', 'failed', 'suppressed')),
  provider text check (provider is null or provider in ('resend', 'mailpit', 'console', 'fake')),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) between 1 and 200),
  attempts integer not null default 0 check (attempts between 0 and 6),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_attempt_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  sent_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_messages_due_idx on public.email_messages (next_attempt_at)
  where status in ('queued', 'processing');
create index email_messages_tenant_idx on public.email_messages (tenant_id, created_at desc);
create index email_messages_related_idx on public.email_messages (related_type, related_id) where related_id is not null;
create index email_messages_created_idx on public.email_messages (created_at);
create unique index email_messages_provider_message_id_key on public.email_messages (provider_message_id)
  where provider_message_id is not null;
create trigger email_messages_updated_at before update on public.email_messages
  for each row execute function private.set_updated_at();
alter table public.email_messages enable row level security;
comment on table public.email_messages is
  'FEAT-007 outbox and delivery status. Metadata only: rendered bodies, links and tokens are never stored here.';

-- Template variables until the message is final (sent or terminally failed), then deleted (D7-3).
create table private.email_payloads (
  message_id uuid primary key references public.email_messages (id) on delete cascade,
  variables jsonb not null check (jsonb_typeof(variables) = 'object' and pg_column_size(variables) <= 16384),
  created_at timestamptz not null default now()
);
alter table private.email_payloads enable row level security;
revoke all on private.email_payloads from public, anon, authenticated;

create table public.email_events (
  id bigint generated always as identity primary key,
  svix_id text not null unique check (length(svix_id) between 1 and 100),
  message_id uuid references public.email_messages (id) on delete cascade,
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  type text not null check (type ~ '^[a-z_]+\.[a-z_]+$' and length(type) <= 60),
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  payload_minimal jsonb not null default '{}'::jsonb check (jsonb_typeof(payload_minimal) = 'object')
);
create index email_events_message_idx on public.email_events (message_id);
create index email_events_provider_message_idx on public.email_events (provider_message_id)
  where message_id is null;
create index email_events_received_idx on public.email_events (received_at);
alter table public.email_events enable row level security;

create table public.email_suppressions (
  email extensions.citext primary key check (length(email) <= 254),
  reason text not null check (reason in ('bounced', 'complained', 'provider_suppressed', 'manual')),
  source text not null check (source in ('webhook', 'admin', 'system')),
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger email_suppressions_updated_at before update on public.email_suppressions
  for each row execute function private.set_updated_at();
alter table public.email_suppressions enable row level security;

-- Privileges: no API writes at all; the only API read is the invitation status policy below.
revoke all on public.email_messages, public.email_events, public.email_suppressions from anon, authenticated;
revoke all on sequence public.email_events_id_seq from anon, authenticated;
grant select on public.email_messages to authenticated;

-- D7-6: business-wide `user.view` holders see delivery status of their business's invitation emails.
-- (FEAT-006 may widen this to branch-scoped viewers by joining invitations.) No other policies exist,
-- so events, suppressions and system emails are invisible to every API role except service_role.
create policy email_messages_select_invitations on public.email_messages for select to authenticated
  using (type = 'invitation'
         and tenant_id in (select private.org_tenant_ids_with_permission('user.view')));

-- Helpers -----------------------------------------------------------------------------------------
-- Status rank for out-of-order webhook events: a status only moves to a higher rank (§3).
create function private.email_status_rank(p_status text) returns integer
language sql immutable set search_path = '' as $$
  select case p_status
    when 'queued' then 0 when 'processing' then 1 when 'sent' then 2 when 'delayed' then 3
    when 'delivered' then 4 when 'bounced' then 5 when 'failed' then 5 when 'suppressed' then 5
    when 'complained' then 6 else -1 end;
$$;
revoke all on function private.email_status_rank(text) from public, anon, authenticated;

-- Resend event type → internal status (null = stored but does not change the status, e.g. opened).
create function private.email_event_status(p_type text) returns text
language sql immutable set search_path = '' as $$
  select case p_type
    when 'email.sent' then 'sent' when 'email.delivered' then 'delivered'
    when 'email.delivery_delayed' then 'delayed' when 'email.bounced' then 'bounced'
    when 'email.complained' then 'complained' when 'email.failed' then 'failed'
    when 'email.suppressed' then 'suppressed' else null end;
$$;
revoke all on function private.email_event_status(text) from public, anon, authenticated;

create function private.email_normalize(p_email text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(p_email));
$$;
revoke all on function private.email_normalize(text) from public, anon, authenticated;

-- Retry policy (D7-4): 6 attempts in total; waits of 1 m, 5 m, 30 m, 2 h and 6 h between them.
create function private.email_max_attempts() returns integer
language sql immutable set search_path = '' as $$ select 6 $$;
revoke all on function private.email_max_attempts() from public, anon, authenticated;

create function private.email_backoff(p_attempts integer) returns interval
language sql immutable set search_path = '' as $$
  select (array['1 minute', '5 minutes', '30 minutes', '2 hours', '6 hours']::interval[])
         [least(greatest(p_attempts, 1), 5)];
$$;
revoke all on function private.email_backoff(integer) from public, anon, authenticated;

-- Removes control characters and caps length; provider errors are reduced to codes in the app already.
create function private.email_sanitize_error(p_error text) returns text
language sql immutable set search_path = '' as $$
  select nullif(left(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g'), 500), '');
$$;
revoke all on function private.email_sanitize_error(text) from public, anon, authenticated;

-- Applies an event status to a message if it ranks higher (caller holds the row lock).
create function private.email_apply_status(p_message_id uuid, p_status text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_current text;
begin
  select status into v_current from public.email_messages where id = p_message_id for update;
  if not found or p_status is null
     or private.email_status_rank(p_status) <= private.email_status_rank(v_current) then
    return false;
  end if;
  update public.email_messages
     set status = p_status,
         status_changed_at = now(),
         delivered_at = case when p_status = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
         failed_at = case when p_status in ('failed', 'bounced') then coalesce(failed_at, now()) else failed_at end,
         locked_until = null
   where id = p_message_id;
  return true;
end;
$$;
revoke all on function private.email_apply_status(uuid, text) from public, anon, authenticated;

create function private.email_suppress(p_email text, p_reason text, p_source text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_email is null or private.email_normalize(p_email) !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$' then
    return;
  end if;
  insert into public.email_suppressions (email, reason, source)
  values (private.email_normalize(p_email), p_reason, p_source)
  on conflict (email) do update
    set reason = excluded.reason, source = excluded.source, created_at = now(), lifted_at = null, lifted_by = null
    where public.email_suppressions.lifted_at is not null;
  -- Messages still waiting for this address will not be sent.
  update public.email_messages
     set status = 'suppressed', status_changed_at = now(), locked_until = null
   where recipient_email = private.email_normalize(p_email)::extensions.citext and status = 'queued';
  delete from private.email_payloads p
   using public.email_messages m
   where m.id = p.message_id and m.status = 'suppressed';
end;
$$;
revoke all on function private.email_suppress(text, text, text) from public, anon, authenticated;

-- Enqueue -----------------------------------------------------------------------------------------
-- Trusted server code (service_role) and definer functions call this. It validates the recipient,
-- is idempotent on p_idempotency_key, and records a suppressed address as status 'suppressed' without
-- storing variables (the caller learns the outcome; nothing is sent).
create function public.email_enqueue(
  p_type text,
  p_recipient text,
  p_variables jsonb,
  p_idempotency_key text,
  p_tenant_id uuid default null,
  p_recipient_user_id uuid default null,
  p_related_type text default null,
  p_related_id uuid default null,
  p_template_version integer default 1
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := private.email_normalize(p_recipient);
  v_existing public.email_messages;
  v_id uuid;
  v_suppressed boolean;
begin
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 200
     or p_idempotency_key ~ '[[:cntrl:][:space:]]' then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if v_email is null or length(v_email) > 254
     or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'invalid_recipient' using errcode = 'P0001';
  end if;
  if p_type is null or p_type not in ('system_notice', 'invitation') then
    raise exception 'unknown_template' using errcode = 'P0001';
  end if;
  if p_variables is null or jsonb_typeof(p_variables) <> 'object' or pg_column_size(p_variables) > 16384 then
    raise exception 'invalid_variables' using errcode = 'P0001';
  end if;

  select * into v_existing from public.email_messages where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.type <> p_type or v_existing.recipient_email <> v_email::extensions.citext then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return v_existing.id;
  end if;

  v_suppressed := exists (select 1 from public.email_suppressions s
                           where s.email = v_email::extensions.citext and s.lifted_at is null);

  insert into public.email_messages (tenant_id, type, template_version, idempotency_key, recipient_email,
                                     recipient_user_id, related_type, related_id, status)
  values (p_tenant_id, p_type, coalesce(p_template_version, 1), p_idempotency_key, v_email,
          p_recipient_user_id, p_related_type, p_related_id,
          case when v_suppressed then 'suppressed' else 'queued' end)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    -- A concurrent enqueue with the same key won the race: same answer as above.
    select * into v_existing from public.email_messages where idempotency_key = p_idempotency_key;
    if v_existing.type <> p_type or v_existing.recipient_email <> v_email::extensions.citext then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return v_existing.id;
  end if;

  if not v_suppressed then
    insert into private.email_payloads (message_id, variables) values (v_id, p_variables);
  end if;
  return v_id;
end;
$$;
comment on function public.email_enqueue(text, text, jsonb, text, uuid, uuid, text, uuid, integer) is
  'SECURITY DEFINER (FEAT-007): outbox insert; service_role and postgres-owned definer functions only.';
revoke all on function public.email_enqueue(text, text, jsonb, text, uuid, uuid, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.email_enqueue(text, text, jsonb, text, uuid, uuid, text, uuid, integer) to service_role;

-- Worker: claim a batch -----------------------------------------------------------------------------
-- Rows are leased (status 'processing', locked_until) with FOR UPDATE SKIP LOCKED, so concurrent
-- workers never claim the same message. A lease that expired (worker crashed mid-send) is reclaimed;
-- the provider Idempotency-Key (= message id) prevents a second delivery of a request that did succeed.
create function public.email_claim_batch(p_limit integer default 10, p_lease_seconds integer default 120)
returns table (
  id uuid, type text, template_version integer, recipient_email text, variables jsonb,
  attempt integer, tenant_id uuid
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_lease interval := make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 30), 900));
  v_row record;
begin
  -- Expired leases that already used every attempt become terminal failures.
  for v_row in
    select m.id, m.tenant_id, m.type, m.attempts from public.email_messages m
     where m.status = 'processing' and m.locked_until < now() and m.attempts >= private.email_max_attempts()
     for update skip locked
  loop
    update public.email_messages
       set status = 'failed', status_changed_at = now(), failed_at = now(), locked_until = null,
           last_error = 'lease_expired'
     where email_messages.id = v_row.id;
    delete from private.email_payloads where message_id = v_row.id;
    perform private.log_audit_event('email.delivery.failed', v_row.tenant_id, 'email_message', v_row.id::text,
                                    'failure', jsonb_build_object('type', v_row.type, 'attempts', v_row.attempts,
                                                                  'reason', 'lease_expired'),
                                    null, 'system', null);
  end loop;

  -- Addresses suppressed after enqueueing are never sent.
  update public.email_messages m
     set status = 'suppressed', status_changed_at = now(), locked_until = null
   where m.id in (select q.id from public.email_messages q
                   where q.status = 'queued'
                     and exists (select 1 from public.email_suppressions s
                                  where s.email = q.recipient_email and s.lifted_at is null)
                   for update skip locked);
  delete from private.email_payloads p using public.email_messages m
   where m.id = p.message_id and m.status = 'suppressed';

  return query
  with due as (
    select m.id from public.email_messages m
     where (m.status = 'queued' and m.next_attempt_at <= now())
        or (m.status = 'processing' and m.locked_until < now())
     order by m.next_attempt_at, m.created_at
     limit v_limit
     for update skip locked
  ), claimed as (
    update public.email_messages m
       set status = 'processing', attempts = m.attempts + 1, locked_until = now() + v_lease,
           last_attempt_at = now(), status_changed_at = now()
      from due where m.id = due.id
    returning m.id, m.type, m.template_version, m.recipient_email::text as recipient_email, m.attempts, m.tenant_id
  )
  select c.id, c.type, c.template_version, c.recipient_email, coalesce(p.variables, '{}'::jsonb), c.attempts, c.tenant_id
    from claimed c left join private.email_payloads p on p.message_id = c.id;
end;
$$;
comment on function public.email_claim_batch(integer, integer) is
  'SECURITY DEFINER (FEAT-007): outbox worker lease with FOR UPDATE SKIP LOCKED; service_role only.';
revoke all on function public.email_claim_batch(integer, integer) from public, anon, authenticated;
grant execute on function public.email_claim_batch(integer, integer) to service_role;

-- Worker: provider accepted the message ---------------------------------------------------------------
-- p_attempt is the lease token returned by the claim: a worker whose lease was taken over cannot
-- overwrite the newer attempt. Returns false when the lease is no longer held.
create function public.email_mark_sent(p_id uuid, p_attempt integer, p_provider text, p_provider_message_id text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_best text;
begin
  if p_provider is null or p_provider not in ('resend', 'mailpit', 'console', 'fake') then
    raise exception 'invalid_provider' using errcode = 'P0001';
  end if;
  update public.email_messages
     set status = 'sent', status_changed_at = now(), sent_at = now(), locked_until = null, last_error = null,
         provider = p_provider, provider_message_id = nullif(left(btrim(coalesce(p_provider_message_id, '')), 200), '')
   where id = p_id and status = 'processing' and attempts = p_attempt;
  if not found then
    return false;
  end if;
  delete from private.email_payloads where message_id = p_id;

  -- Webhooks can arrive before this update: attach them now and apply the highest-ranked status.
  if p_provider_message_id is not null then
    update public.email_events set message_id = p_id
     where provider_message_id = p_provider_message_id and message_id is null;
    select s into v_best
      from (select private.email_event_status(e.type) as s from public.email_events e where e.message_id = p_id) x
     where s is not null
     order by private.email_status_rank(s) desc limit 1;
    perform private.email_apply_status(p_id, v_best);
  end if;
  return true;
end;
$$;
comment on function public.email_mark_sent(uuid, integer, text, text) is
  'SECURITY DEFINER (FEAT-007): outbox worker result; service_role only.';
revoke all on function public.email_mark_sent(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.email_mark_sent(uuid, integer, text, text) to service_role;

-- Worker: delivery attempt failed -------------------------------------------------------------------
-- Transient errors are retried with backoff until the attempt limit; permanent errors fail at once.
-- Returns the resulting status ('queued' or 'failed'), or 'stale' when the lease is no longer held.
create function public.email_mark_failed(p_id uuid, p_attempt integer, p_error text, p_permanent boolean)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_msg public.email_messages;
  v_error text := coalesce(private.email_sanitize_error(p_error), 'unknown_error');
begin
  select * into v_msg from public.email_messages where id = p_id for update;
  if not found or v_msg.status <> 'processing' or v_msg.attempts <> p_attempt then
    return 'stale';
  end if;
  if coalesce(p_permanent, true) or v_msg.attempts >= private.email_max_attempts() then
    update public.email_messages
       set status = 'failed', status_changed_at = now(), failed_at = now(), locked_until = null, last_error = v_error
     where id = p_id;
    delete from private.email_payloads where message_id = p_id;
    perform private.log_audit_event('email.delivery.failed', v_msg.tenant_id, 'email_message', p_id::text, 'failure',
                                    jsonb_build_object('type', v_msg.type, 'attempts', v_msg.attempts,
                                                       'permanent', coalesce(p_permanent, true)),
                                    null, 'system', null);
    return 'failed';
  end if;
  update public.email_messages
     set status = 'queued', status_changed_at = now(), locked_until = null, last_error = v_error,
         next_attempt_at = now() + private.email_backoff(v_msg.attempts)
   where id = p_id;
  return 'queued';
end;
$$;
comment on function public.email_mark_failed(uuid, integer, text, boolean) is
  'SECURITY DEFINER (FEAT-007): outbox worker result with backoff; service_role only.';
revoke all on function public.email_mark_failed(uuid, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.email_mark_failed(uuid, integer, text, boolean) to service_role;

-- Webhooks ----------------------------------------------------------------------------------------
-- Called after the route verified the Svix signature. Idempotent on svix_id. Returns 'duplicate',
-- 'recorded' (status applied or not, message known) or 'unmatched' (no outbox message, e.g. a Supabase
-- Auth email sent through Resend SMTP; bounces and complaints still suppress the address).
create function public.email_record_event(
  p_svix_id text,
  p_type text,
  p_occurred_at timestamptz,
  p_provider_message_id text,
  p_recipient text default null,
  p_bounce_type text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_event_id bigint;
  v_message public.email_messages;
  v_status text := private.email_event_status(p_type);
  v_recipient text;
begin
  if p_svix_id is null or length(p_svix_id) not between 1 and 100
     or p_type is null or p_type !~ '^[a-z_]+\.[a-z_]+$' or length(p_type) > 60 then
    raise exception 'invalid_event' using errcode = 'P0001';
  end if;

  select * into v_message from public.email_messages
   where provider_message_id = nullif(left(p_provider_message_id, 200), '') and provider = 'resend';

  insert into public.email_events (svix_id, message_id, provider_message_id, type, occurred_at, payload_minimal)
  values (p_svix_id, v_message.id, nullif(left(p_provider_message_id, 200), ''), p_type, p_occurred_at,
          jsonb_strip_nulls(jsonb_build_object('bounce_type', left(p_bounce_type, 40))))
  on conflict (svix_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then
    return 'duplicate';
  end if;

  v_recipient := coalesce(v_message.recipient_email::text, p_recipient);
  -- Hard bounces, complaints and provider suppressions stop future sends to the address (§3).
  if p_type = 'email.complained' then
    perform private.email_suppress(v_recipient, 'complained', 'webhook');
  elsif p_type = 'email.bounced' and lower(coalesce(p_bounce_type, '')) <> 'transient' then
    perform private.email_suppress(v_recipient, 'bounced', 'webhook');
  elsif p_type = 'email.suppressed' then
    perform private.email_suppress(v_recipient, 'provider_suppressed', 'webhook');
  end if;

  if v_message.id is null then
    return 'unmatched';
  end if;
  perform private.email_apply_status(v_message.id, v_status);
  return 'recorded';
end;
$$;
comment on function public.email_record_event(text, text, timestamptz, text, text, text) is
  'SECURITY DEFINER (FEAT-007): verified Resend webhook events; service_role only.';
revoke all on function public.email_record_event(text, text, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.email_record_event(text, text, timestamptz, text, text, text) to service_role;

-- Rejected webhook calls are audited (warning level, §5), capped at 60 per hour so a flood of forged
-- requests cannot fill the audit log.
create function public.email_webhook_rejected(p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_reason is null or p_reason not in ('missing_headers', 'invalid_signature', 'stale_timestamp', 'invalid_payload', 'not_configured') then
    raise exception 'invalid_reason' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('email.webhook.rejected', 60, 3600) then
    return false;
  end if;
  perform private.log_audit_event('email.webhook.rejected', null, 'webhook', 'resend', 'denied',
                                  jsonb_build_object('reason', p_reason), null, 'system', null);
  return true;
end;
$$;
comment on function public.email_webhook_rejected(text) is
  'SECURITY DEFINER (FEAT-007): audit of refused webhook calls, rate-capped; service_role only.';
revoke all on function public.email_webhook_rejected(text) from public, anon, authenticated;
grant execute on function public.email_webhook_rejected(text) to service_role;

-- Retention (DATABASE.md §8: 180 days, metadata only) ---------------------------------------------
create function public.email_purge_expired(p_retention_days integer default 180) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(coalesce(p_retention_days, 180), 30));
  v_count integer;
begin
  delete from public.email_messages
   where created_at < v_cutoff and status not in ('queued', 'processing');
  get diagnostics v_count = row_count;
  delete from public.email_events where message_id is null and received_at < v_cutoff;
  return v_count;
end;
$$;
comment on function public.email_purge_expired(integer) is
  'SECURITY DEFINER (FEAT-007): retention purge (min 30 days); service_role only.';
revoke all on function public.email_purge_expired(integer) from public, anon, authenticated;
grant execute on function public.email_purge_expired(integer) to service_role;
