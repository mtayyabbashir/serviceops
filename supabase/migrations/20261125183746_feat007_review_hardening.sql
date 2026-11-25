-- FEAT-007 Stage 8 review fixes (docs/features/FEAT-007/VERIFICATION.md). Forward-only changes to
-- 20261125180720_feat007_email_outbox.sql. All functions stay SECURITY DEFINER, search_path = '',
-- service_role only (none is an authenticated RPC).

-- MN-5: signed-in readers get only the columns the invitation status screen needs. ------------------
revoke select on public.email_messages from authenticated;
grant select (id, tenant_id, type, status, recipient_email, related_type, related_id,
              sent_at, delivered_at, failed_at, status_changed_at, created_at, updated_at)
  on public.email_messages to authenticated;

-- MJ-2: one advisory lock per provider message id serialises "record event" and "mark sent", so an
-- event can't be stored unattached after the worker already looked for early events. ---------------
create function private.email_lock_provider_id(p_provider_message_id text) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('email_provider_message:' || p_provider_message_id, 0));
$$;
revoke all on function private.email_lock_provider_id(text) from public, anon, authenticated;

-- Attaches stored events that have no message yet but whose provider id now matches one, and applies
-- their highest-ranked status. Safety net for MJ-2; called by the worker claim and the purge.
create function private.email_link_orphan_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
  v_count integer := 0;
  v_best text;
begin
  for v_row in
    select distinct m.id
      from public.email_events e
      join public.email_messages m on m.provider_message_id = e.provider_message_id and m.provider = 'resend'
     where e.message_id is null
  loop
    update public.email_events e set message_id = v_row.id
      from public.email_messages m
     where m.id = v_row.id and e.message_id is null and e.provider_message_id = m.provider_message_id;
    select s into v_best
      from (select private.email_event_status(e.type) as s from public.email_events e where e.message_id = v_row.id) x
     where s is not null
     order by private.email_status_rank(s) desc limit 1;
    perform private.email_apply_status(v_row.id, v_best);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.email_link_orphan_events() from public, anon, authenticated;

-- MN-1: the idempotency conflict check includes tenant and related record. ---------------------------
-- Contract unchanged (same signature and return); only the conflict rule is stricter.
create or replace function public.email_enqueue(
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
    -- The key exists: same message only if everything that identifies it matches (no cross-tenant
    -- answer for a reused key).
    select * into v_existing from public.email_messages where idempotency_key = p_idempotency_key;
    if v_existing.type <> p_type
       or v_existing.recipient_email <> v_email::extensions.citext
       or v_existing.tenant_id is distinct from p_tenant_id
       or v_existing.related_type is distinct from p_related_type
       or v_existing.related_id is distinct from p_related_id then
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

-- MJ-1 + nit: the claim never resends an in-flight message older than the provider's 24 h idempotency
-- window (D7-15), and never claims a message without attempts left. ----------------------------------
create or replace function public.email_claim_batch(p_limit integer default 10, p_lease_seconds integer default 120)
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
  v_reason text;
begin
  -- Expired leases that can't be retried safely become terminal failures:
  --  * no attempts left, or
  --  * the attempt started more than 23 h ago: the provider may have accepted it, and its idempotency
  --    key (24 h) would no longer prevent a second delivery.
  for v_row in
    select m.id, m.tenant_id, m.type, m.attempts,
           (m.last_attempt_at < now() - interval '23 hours') as too_old
      from public.email_messages m
     where m.status = 'processing' and m.locked_until < now()
       and (m.attempts >= private.email_max_attempts() or m.last_attempt_at < now() - interval '23 hours')
     for update skip locked
  loop
    v_reason := case when v_row.too_old then 'lease_expired_unknown' else 'lease_expired' end;
    update public.email_messages
       set status = 'failed', status_changed_at = now(), failed_at = now(), locked_until = null,
           last_error = v_reason
     where email_messages.id = v_row.id;
    delete from private.email_payloads where message_id = v_row.id;
    perform private.log_audit_event('email.delivery.failed', v_row.tenant_id, 'email_message', v_row.id::text,
                                    'failure', jsonb_build_object('type', v_row.type, 'attempts', v_row.attempts,
                                                                  'reason', v_reason),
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

  perform private.email_link_orphan_events();

  return query
  with due as (
    select m.id from public.email_messages m
     where m.attempts < private.email_max_attempts()
       and ((m.status = 'queued' and m.next_attempt_at <= now())
            or (m.status = 'processing' and m.locked_until < now()))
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

-- MJ-1: a worker that runs out of time hands back claimed messages it has NOT sent, without using up
-- an attempt, so they are not mistaken for crashed sends later. -------------------------------------
create function public.email_release_claim(p_id uuid, p_attempt integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.email_messages
     set status = 'queued', attempts = attempts - 1, locked_until = null, next_attempt_at = now(),
         status_changed_at = now()
   where id = p_id and status = 'processing' and attempts = p_attempt and attempts > 0;
  return found;
end;
$$;
comment on function public.email_release_claim(uuid, integer) is
  'SECURITY DEFINER (FEAT-007 review MJ-1): return an unsent claim to the queue; service_role only.';
revoke all on function public.email_release_claim(uuid, integer) from public, anon, authenticated;
grant execute on function public.email_release_claim(uuid, integer) to service_role;

-- MJ-2: mark_sent takes the provider-id lock before attaching early events. --------------------------
create or replace function public.email_mark_sent(p_id uuid, p_attempt integer, p_provider text, p_provider_message_id text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_best text;
  v_provider_id text := nullif(left(btrim(coalesce(p_provider_message_id, '')), 200), '');
begin
  if p_provider is null or p_provider not in ('resend', 'mailpit', 'console', 'fake') then
    raise exception 'invalid_provider' using errcode = 'P0001';
  end if;
  if v_provider_id is not null then
    perform private.email_lock_provider_id(v_provider_id);
  end if;
  update public.email_messages
     set status = 'sent', status_changed_at = now(), sent_at = now(), locked_until = null, last_error = null,
         provider = p_provider, provider_message_id = v_provider_id
   where id = p_id and status = 'processing' and attempts = p_attempt;
  if not found then
    return false;
  end if;
  delete from private.email_payloads where message_id = p_id;

  if v_provider_id is not null then
    update public.email_events set message_id = p_id
     where provider_message_id = v_provider_id and message_id is null;
    select s into v_best
      from (select private.email_event_status(e.type) as s from public.email_events e where e.message_id = p_id) x
     where s is not null
     order by private.email_status_rank(s) desc limit 1;
    perform private.email_apply_status(p_id, v_best);
  end if;
  return true;
end;
$$;

create or replace function public.email_record_event(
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
  v_provider_id text := nullif(left(p_provider_message_id, 200), '');
  v_recipient text;
begin
  if p_svix_id is null or length(p_svix_id) not between 1 and 100
     or p_type is null or p_type !~ '^[a-z_]+\.[a-z_]+$' or length(p_type) > 60 then
    raise exception 'invalid_event' using errcode = 'P0001';
  end if;

  if v_provider_id is not null then
    perform private.email_lock_provider_id(v_provider_id);
    select * into v_message from public.email_messages
     where provider_message_id = v_provider_id and provider = 'resend';
  end if;

  insert into public.email_events (svix_id, message_id, provider_message_id, type, occurred_at, payload_minimal)
  values (p_svix_id, v_message.id, v_provider_id, p_type, p_occurred_at,
          jsonb_strip_nulls(jsonb_build_object('bounce_type', left(p_bounce_type, 40))))
  on conflict (svix_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then
    return 'duplicate';
  end if;

  v_recipient := coalesce(v_message.recipient_email::text, p_recipient);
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

-- MN-6: retention also covers lifted suppressions; erasure path for a person's address (D7-18). -------
create or replace function public.email_purge_expired(p_retention_days integer default 180) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(coalesce(p_retention_days, 180), 30));
  v_count integer;
begin
  perform private.email_link_orphan_events();
  delete from public.email_messages
   where created_at < v_cutoff and status not in ('queued', 'processing');
  get diagnostics v_count = row_count;
  delete from public.email_events where message_id is null and received_at < v_cutoff;
  delete from public.email_suppressions where lifted_at is not null and lifted_at < v_cutoff;
  return v_count;
end;
$$;

create function public.email_erase_address(p_email text, p_keep_suppression boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := private.email_normalize(p_email);
  v_count integer;
begin
  if v_email is null or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$' then
    raise exception 'invalid_recipient' using errcode = 'P0001';
  end if;
  -- Events of these messages are deleted with them (on delete cascade), payloads too.
  delete from public.email_messages where recipient_email = v_email::extensions.citext;
  get diagnostics v_count = row_count;
  -- An active suppression is kept by default: it records the person's objection (complaint) or a dead
  -- address, and deleting it would allow mail to them again.
  if not coalesce(p_keep_suppression, true) then
    delete from public.email_suppressions where email = v_email::extensions.citext;
  end if;
  perform private.log_audit_event('email.address.erased', null, 'email_address', null, 'success',
                                  jsonb_build_object('messages', v_count,
                                                     'suppression_kept', coalesce(p_keep_suppression, true)),
                                  null, 'system', null);
  return v_count;
end;
$$;
comment on function public.email_erase_address(text, boolean) is
  'SECURITY DEFINER (FEAT-007 review MN-6): erasure of one address''s email records; service_role only (operator).';
revoke all on function public.email_erase_address(text, boolean) from public, anon, authenticated;
grant execute on function public.email_erase_address(text, boolean) to service_role;
