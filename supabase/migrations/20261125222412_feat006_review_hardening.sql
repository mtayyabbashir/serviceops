-- FEAT-006 Stage 8 hardening (independent review MJ-1, MN-1..MN-4 and nits;
-- docs/features/FEAT-006/VERIFICATION.md). Forward-only: the FEAT-006 migration is unchanged.
--
--  * MJ-1: acceptance re-evaluates the delegation rule for the person who last sent the invitation, with
--    user-id variants of the helpers (aal/MFA are session properties and don't apply here). A demoted or
--    departed inviter's invitations are refused (`inviter_no_longer_authorised`, audited).
--  * MN-1: create/resend/revoke return refusal keys instead of raising, so refusals keep their rate-limit
--    count and are audited by the database even for direct API calls.
--  * MN-2: link origin and TTL are no longer API parameters. Trusted server code (service_role) sets them in
--    private.app_settings; the TTL is capped at 168 hours.
--  * MN-3: cancelling dead-token emails also covers expired-lease `processing` messages and marks them
--    with a `cancelled_*` error key (shown as "Cancelled").
--  * MN-4: revoke and the list's `can_manage` use the same delegation rule as create/resend.
--  * Nits: `last_sent_by` records who sent the current link (resend by another person); email lookups use
--    exact lower-case matches (Supabase Auth stores addresses in lower case) so the email index applies.

-- Who sent the current link ------------------------------------------------------------------------------
alter table public.invitations add column last_sent_by uuid references auth.users (id) on delete set null;
update public.invitations set last_sent_by = invited_by where last_sent_by is null;
grant select (last_sent_by) on public.invitations to authenticated;

-- Settings (MN-2) -------------------------------------------------------------------------------------------
insert into private.app_settings (key, value) values ('invitation_ttl_hours', '168'::jsonb)
on conflict (key) do nothing;

create function private.invitation_ttl() returns interval
language sql stable security definer set search_path = '' as $$
  select make_interval(hours => least(greatest(coalesce(
    (select (value #>> '{}')::integer from private.app_settings where key = 'invitation_ttl_hours'), 168), 1), 168));
$$;

create function private.invitation_origin() returns text
language sql stable security definer set search_path = '' as $$
  select value #>> '{}' from private.app_settings where key = 'invitation_link_origin';
$$;

-- Trusted server code records the application origin (NEXT_PUBLIC_APP_URL) and INVITATION_TTL_HOURS
-- before inviting. Idempotent; only service_role may call it.
create function public.invitation_configure(p_app_origin text, p_ttl_hours integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.invitation_valid_origin(p_app_origin) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into private.app_settings (key, value) values
    ('invitation_link_origin', to_jsonb(p_app_origin)),
    ('invitation_ttl_hours', to_jsonb(least(greatest(coalesce(p_ttl_hours, 168), 1), 168)))
  on conflict (key) do update set value = excluded.value, updated_at = now()
    where private.app_settings.value is distinct from excluded.value;
end;
$$;
comment on function public.invitation_configure(text, integer) is
  'SECURITY DEFINER (FEAT-006 MN-2): link origin and TTL (≤ 168 h) from trusted server config; service_role only.';
revoke all on function public.invitation_configure(text, integer) from public, anon, authenticated;
grant execute on function public.invitation_configure(text, integer) to service_role;

-- User-id variants of the delegation helpers (MJ-1) ----------------------------------------------------------
-- Does p_user hold p_perm in p_tenant business-wide (p_branch null) or at p_branch (business-wide or through a
-- grant for that active branch)? Same scope semantics as tenant/branch helpers, without session (aal) rules.
create function private.user_holds_at(p_user uuid, p_tenant uuid, p_branch uuid, p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.memberships m
      join public.tenants t on t.id = m.tenant_id and t.status in ('trial', 'active')
      join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
      join public.roles r on r.id = mr.role_id and r.status = 'active' and (r.tenant_id is null or r.tenant_id = m.tenant_id)
      join public.role_permissions rp on rp.role_id = r.id and rp.permission_code = p_perm
      left join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id
     where m.user_id = p_user and m.tenant_id = p_tenant and m.status = 'active'
       and ((r.scope = 'organization' and mr.branch_id is null)
            or (p_branch is not null and r.scope = 'branch' and mr.branch_id = p_branch and b.status = 'active')));
$$;

create function private.user_is_business_admin(p_user uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.memberships m
      join public.tenants t on t.id = m.tenant_id and t.status in ('trial', 'active')
      join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.branch_id is null
      join public.roles r on r.id = mr.role_id and r.tenant_id is null and r.key = 'business_admin' and r.status = 'active'
     where m.user_id = p_user and m.tenant_id = p_tenant and m.status = 'active');
$$;

-- invitation_refusal for a given person (the rule of D6-1/D6-2, evaluated now for someone else).
create function private.invitation_refusal_for_user(p_user uuid, p_tenant uuid, p_role_id uuid, p_branch_id uuid)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.roles;
begin
  if p_user is null then
    return 'forbidden';
  end if;
  select * into v_role from public.roles
   where id = p_role_id and status = 'active' and (tenant_id is null or tenant_id = p_tenant);
  if not found then
    return 'invalid_role';
  end if;
  if v_role.scope = 'organization' then
    if p_branch_id is not null then
      return 'invalid_branch';
    end if;
    if not private.user_holds_at(p_user, p_tenant, null, 'user.invite')
       or exists (select 1 from public.role_permissions rp where rp.role_id = v_role.id
                   and not private.user_holds_at(p_user, p_tenant, null, rp.permission_code)) then
      return 'role_not_delegable';
    end if;
  else
    if p_branch_id is null or not exists (select 1 from public.branches b
                                            where b.id = p_branch_id and b.tenant_id = p_tenant and b.status = 'active') then
      return 'invalid_branch';
    end if;
    if not private.user_holds_at(p_user, p_tenant, p_branch_id, 'user.invite') then
      return 'branch_not_covered';
    end if;
    if exists (select 1 from public.role_permissions rp where rp.role_id = v_role.id
                and not private.user_holds_at(p_user, p_tenant, p_branch_id, rp.permission_code)) then
      return 'role_not_delegable';
    end if;
  end if;
  if v_role.tenant_id is null and v_role.key = 'business_admin' and not private.user_is_business_admin(p_user, p_tenant) then
    return 'role_not_delegable';
  end if;
  return null;
end;
$$;

-- Refusal audit (MN-1). The tenant is recorded only when it exists (probes of unknown ids keep null).
create function private.invitation_audit_denied(p_action text, p_tenant uuid, p_invitation uuid, p_reason text, p_extra jsonb)
returns void
language sql security definer set search_path = '' as $$
  select private.log_audit_event(p_action,
                                 (select id from public.tenants where id = p_tenant),
                                 'invitation', p_invitation::text, 'denied',
                                 jsonb_build_object('reason', p_reason) || coalesce(p_extra, '{}'::jsonb));
$$;

-- MN-3: cancel unsent emails carrying a dead token, including expired-lease `processing` ones.
create or replace function private.invitation_cancel_queued_emails(p_invitation_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.email_messages
     set status = 'failed', status_changed_at = now(), failed_at = now(), locked_until = null,
         last_error = 'cancelled_' || p_reason
   where related_type = 'invitation' and related_id = p_invitation_id
     and (status = 'queued' or (status = 'processing' and locked_until < now()));
  delete from private.email_payloads p
   using public.email_messages m
   where m.id = p.message_id and m.related_type = 'invitation' and m.related_id = p_invitation_id
     and m.status in ('failed', 'suppressed');
end;
$$;

-- Email with the origin from settings and the sender of the current link.
drop function private.invitation_enqueue_email(public.invitations, text, text);
create function private.invitation_enqueue_email(p_invitation public.invitations, p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_origin text := private.invitation_origin();
  v_tenant_name text;
  v_role_name text;
  v_branch_name text;
  v_inviter text;
begin
  if not private.invitation_valid_origin(v_origin) then
    raise exception 'not_configured' using errcode = 'P0001';
  end if;
  select name into v_tenant_name from public.tenants where id = p_invitation.tenant_id;
  select name into v_role_name from public.roles where id = p_invitation.role_id;
  select name into v_branch_name from public.branches where id = p_invitation.branch_id;
  select nullif(btrim(concat_ws(' ', first_name, last_name)), '') into v_inviter
    from public.profiles where id = coalesce(p_invitation.last_sent_by, p_invitation.invited_by);
  return public.email_enqueue(
    'invitation',
    p_invitation.email::text,
    jsonb_strip_nulls(jsonb_build_object(
      'businessName', left(v_tenant_name, 120),
      'inviterName', left(coalesce(v_inviter, 'Your administrator'), 120),
      'roleName', left(v_role_name || coalesce(' · ' || v_branch_name, ''), 80),
      'acceptUrl', v_origin || '/invite/' || p_token,
      'expiresAt', to_char(p_invitation.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'recipientFirstName', p_invitation.first_name,
      'personalMessage', p_invitation.personal_message)),
    'invitation:' || p_invitation.id::text || ':send:' || p_invitation.send_count::text,
    p_invitation.tenant_id,
    null,
    'invitation',
    p_invitation.id,
    1);
end;
$$;
revoke all on function private.invitation_ttl(), private.invitation_origin(),
  private.user_holds_at(uuid, uuid, uuid, text), private.user_is_business_admin(uuid, uuid),
  private.invitation_refusal_for_user(uuid, uuid, uuid, uuid),
  private.invitation_audit_denied(text, uuid, uuid, text, jsonb),
  private.invitation_enqueue_email(public.invitations, text)
  from public, anon, authenticated;

-- Exact (lower-case) address lookups ------------------------------------------------------------------------
create or replace function private.membership_status_for_email(p_tenant uuid, p_email text) returns text
language sql stable security definer set search_path = '' as $$
  select m.status from public.memberships m join auth.users u on u.id = m.user_id
   where m.tenant_id = p_tenant and u.email = lower(btrim(p_email))
   order by case m.status when 'active' then 0 when 'suspended' then 1 else 2 end
   limit 1;
$$;

-- Authenticated RPCs: no origin/TTL parameters; refusals returned and audited (MN-1, MN-2) -------------------
drop function public.create_invitation(uuid, text, text, text, uuid, uuid, text, text, integer);
drop function public.resend_invitation(uuid, text, integer);
drop function public.revoke_invitation(uuid);

-- Returns (result, invitation_id): result 'created' or a refusal key (see TSD). Refusals of authority
-- (forbidden, role/branch delegation) are audited as invitation.create_denied.
create function public.create_invitation(
  p_tenant_id uuid,
  p_email text,
  p_first_name text,
  p_last_name text,
  p_role_id uuid,
  p_branch_id uuid,
  p_message text
) returns table (result text, invitation_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_first text := private.invitation_clean_line(p_first_name, 80);
  v_last text := private.invitation_clean_line(p_last_name, 80);
  v_message text := nullif(btrim(replace(replace(coalesce(p_message, ''), E'\r\n', E'\n'), E'\r', E'\n')), '');
  v_refusal text;
  v_member text;
  v_token record;
  v_row public.invitations;
  v_stale uuid;
begin
  if v_uid is null then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  -- Counted for every attempt, refusals included (they are no longer rolled back).
  if not private.rate_limit_hit('invite.create:' || v_uid::text, 20, 3600)
     or (p_tenant_id is not null and not private.rate_limit_hit('invite.tenant:' || p_tenant_id::text, 100, 86400)) then
    return query select 'rate_limited'::text, null::uuid;
    return;
  end if;
  if p_tenant_id is null or not private.has_permission(p_tenant_id, 'user.invite') then
    perform private.invitation_audit_denied('invitation.create_denied', p_tenant_id, null, 'forbidden',
                                            jsonb_build_object('role_id', p_role_id, 'branch_id', p_branch_id));
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;

  if length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    return query select 'invalid_email'::text, null::uuid;
    return;
  end if;
  if v_first = '!' or v_last = '!' then
    return query select 'invalid_name'::text, null::uuid;
    return;
  end if;
  if v_message is not null and (length(v_message) > 500 or v_message ~ '[\x01-\x09\x0b-\x1f\x7f]') then
    return query select 'invalid_message'::text, null::uuid;
    return;
  end if;

  v_refusal := private.invitation_refusal(p_tenant_id, p_role_id, p_branch_id);
  if v_refusal is not null then
    perform private.invitation_audit_denied('invitation.create_denied', p_tenant_id, null, v_refusal,
                                            jsonb_build_object('role_id', p_role_id, 'branch_id', p_branch_id));
    return query select v_refusal, null::uuid;
    return;
  end if;

  v_member := private.membership_status_for_email(p_tenant_id, v_email);
  if v_member = 'active' then
    return query select 'already_member'::text, null::uuid;
    return;
  elsif v_member is not null then
    return query select 'member_inactive'::text, null::uuid;
    return;
  end if;

  for v_stale in
    select i.id from public.invitations i
     where i.tenant_id = p_tenant_id and i.email = v_email::extensions.citext and i.status = 'pending' and i.expires_at <= now()
     for update
  loop
    perform private.invitation_mark_expired(v_stale);
  end loop;
  if exists (select 1 from public.invitations i
              where i.tenant_id = p_tenant_id and i.email = v_email::extensions.citext and i.status = 'pending') then
    return query select 'invitation_pending'::text, null::uuid;
    return;
  end if;

  select * into v_token from private.invitation_new_token();
  begin
    insert into public.invitations (tenant_id, email, first_name, last_name, role_id, branch_id, personal_message,
                                    invited_by, last_sent_by, token_hash, expires_at)
    values (p_tenant_id, v_email, v_first, v_last, p_role_id, p_branch_id, v_message, v_uid, v_uid, v_token.token_hash,
            now() + private.invitation_ttl())
    returning * into v_row;
  exception when unique_violation then
    return query select 'invitation_pending'::text, null::uuid;  -- concurrent duplicate
    return;
  end;

  perform private.invitation_enqueue_email(v_row, v_token.token);
  perform private.log_audit_event('invitation.created', p_tenant_id, 'invitation', v_row.id::text, 'success',
    jsonb_build_object('role_id', v_row.role_id, 'branch_id', v_row.branch_id, 'expires_at', v_row.expires_at));
  return query select 'created'::text, v_row.id;
end;
$$;
comment on function public.create_invitation(uuid, text, text, text, uuid, uuid, text) is
  'SECURITY DEFINER (FEAT-006): user.invite + delegation checked inside; refusals returned and audited; token only emailed.';

-- Returns 'resent' or a refusal key. Issuing a new link is a new delegation by the resender.
create function public.resend_invitation(p_invitation_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invitations;
  v_refusal text;
  v_token record;
begin
  if v_uid is null then
    return 'forbidden';
  end if;
  if not private.rate_limit_hit('invite.resend:' || v_uid::text, 30, 3600) then
    return 'rate_limited';
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found or not private.has_permission(v_inv.tenant_id, 'user.invite') then
    perform private.invitation_audit_denied('invitation.resend_denied', v_inv.tenant_id, v_inv.id, 'forbidden', null);
    return 'forbidden';
  end if;
  v_refusal := private.invitation_refusal(v_inv.tenant_id, v_inv.role_id, v_inv.branch_id);
  if v_refusal is not null then
    perform private.invitation_audit_denied('invitation.resend_denied', v_inv.tenant_id, v_inv.id, v_refusal, null);
    return v_refusal;
  end if;

  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if v_inv.status <> 'pending' then
    return 'invitation_not_pending';
  end if;
  if v_inv.send_count >= 5 then
    return 'resend_limit';
  end if;
  if v_inv.last_sent_at > now() - interval '10 minutes' then
    return 'resend_too_soon';
  end if;
  if private.membership_status_for_email(v_inv.tenant_id, v_inv.email::text) is not null then
    return 'already_member';
  end if;

  perform private.invitation_cancel_queued_emails(v_inv.id, 'invitation_resent');
  select * into v_token from private.invitation_new_token();
  update public.invitations
     set token_hash = v_token.token_hash, send_count = send_count + 1, last_sent_at = now(), last_sent_by = v_uid,
         expires_at = now() + private.invitation_ttl()
   where id = v_inv.id
  returning * into v_inv;
  perform private.invitation_enqueue_email(v_inv, v_token.token);
  perform private.log_audit_event('invitation.resent', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('send_count', v_inv.send_count, 'expires_at', v_inv.expires_at));
  return 'resent';
end;
$$;
comment on function public.resend_invitation(uuid) is
  'SECURITY DEFINER (FEAT-006): rotates the token; user.invite + delegation checked inside; refusals audited.';

-- Returns 'revoked' or a refusal key (MN-4: only someone who could issue this invitation may revoke it).
create function public.revoke_invitation(p_invitation_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invitations;
  v_refusal text;
begin
  if v_uid is null then
    return 'forbidden';
  end if;
  if not private.rate_limit_hit('invite.revoke:' || v_uid::text, 60, 3600) then
    return 'rate_limited';
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id;
  v_refusal := case when not found then 'forbidden'
                    else private.invitation_refusal(v_inv.tenant_id, v_inv.role_id, v_inv.branch_id) end;
  if v_refusal is not null then
    perform private.invitation_audit_denied('invitation.revoke_denied', v_inv.tenant_id, v_inv.id, v_refusal, null);
    return v_refusal;
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if v_inv.status <> 'pending' then
    return 'invitation_not_pending';
  end if;
  update public.invitations set status = 'revoked', revoked_at = now(), revoked_by = v_uid where id = v_inv.id;
  perform private.invitation_cancel_queued_emails(v_inv.id, 'invitation_revoked');
  perform private.log_audit_event('invitation.revoked', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('role_id', v_inv.role_id, 'branch_id', v_inv.branch_id));
  return 'revoked';
end;
$$;
comment on function public.revoke_invitation(uuid) is
  'SECURITY DEFINER (FEAT-006): same delegation rule as create; refusals audited.';

revoke all on function public.create_invitation(uuid, text, text, text, uuid, uuid, text),
  public.resend_invitation(uuid), public.revoke_invitation(uuid) from public, anon;
grant execute on function public.create_invitation(uuid, text, text, text, uuid, uuid, text),
  public.resend_invitation(uuid), public.revoke_invitation(uuid) to authenticated;

-- List: `cancelled` delivery for cancelled emails (MN-3); can_manage = the delegation rule (MN-4) --------------
create or replace function public.list_invitations(p_tenant_id uuid)
returns table (
  id uuid, email text, first_name text, last_name text, role_id uuid, role_name text, branch_id uuid,
  branch_name text, status text, expires_at timestamptz, send_count integer, last_sent_at timestamptz,
  created_at timestamptz, accepted_at timestamptz, revoked_at timestamptz, invited_by_name text,
  delivery_status text, can_manage boolean
)
language sql stable security definer set search_path = '' as $$
  with org_view as (
    select exists (select 1 from private.org_tenant_ids_with_permission('user.view') t where t = p_tenant_id)
        or exists (select 1 from private.org_tenant_ids_with_permission('user.invite') t where t = p_tenant_id) as ok
  ), branch_view as (
    select id from private.branch_ids_with_permission('user.view') id
    union select id from private.branch_ids_with_permission('user.invite') id
  )
  select i.id, i.email::text, i.first_name, i.last_name, i.role_id, r.name, i.branch_id, b.name,
         case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
         i.expires_at, i.send_count, i.last_sent_at, i.created_at, i.accepted_at, i.revoked_at,
         nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
         (select case when m.status = 'failed' and m.last_error like 'cancelled\_%' then 'cancelled' else m.status end
            from public.email_messages m
           where m.related_type = 'invitation' and m.related_id = i.id
           order by m.created_at desc limit 1),
         (i.status = 'pending' and private.invitation_refusal(i.tenant_id, i.role_id, i.branch_id) is null)
    from public.invitations i
    join public.roles r on r.id = i.role_id
    left join public.branches b on b.id = i.branch_id
    left join public.profiles p on p.id = coalesce(i.last_sent_by, i.invited_by)
   where i.tenant_id = p_tenant_id
     and private.mfa_satisfied()
     and ((select ok from org_view) or i.branch_id in (select id from branch_view))
     and (i.status = 'pending' or i.updated_at > now() - interval '30 days')
   order by (i.status = 'pending') desc, i.created_at desc
   limit 200;
$$;

-- Preview: exact lower-case address match ----------------------------------------------------------------------
create or replace function public.invitation_preview(p_token_hash text)
returns table (
  state text, invitation_id uuid, tenant_name text, tenant_slug text, role_name text, branch_name text,
  inviter_name text, email text, expires_at timestamptz, account_state text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_inv public.invitations;
  v_tenant public.tenants;
  v_user auth.users;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  select * into v_inv from public.invitations where token_hash = decode(p_token_hash, 'hex');
  if found then
    select * into v_tenant from public.tenants where id = v_inv.tenant_id;
  end if;
  if not found or v_tenant.status not in ('trial', 'active') then
    return query select 'invalid'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  if v_inv.status <> 'pending' or v_inv.expires_at <= now() then
    return query select (case when v_inv.status = 'pending' then 'expired' else v_inv.status end)::text,
      null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  select * into v_user from auth.users u where u.email = v_inv.email::text limit 1;
  return query
  select 'pending'::text, v_inv.id, v_tenant.name, v_tenant.slug::text, r.name, b.name,
         nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
         v_inv.email::text, v_inv.expires_at,
         case
           when v_user.id is null then 'none'
           when coalesce(v_user.encrypted_password, '') = ''
                and not exists (select 1 from auth.mfa_factors f where f.user_id = v_user.id and f.status = 'verified')
                and (v_user.banned_until is null or v_user.banned_until < now())
             then 'needs_setup'
           else 'existing' end
    from public.roles r
    left join public.branches b on b.id = v_inv.branch_id
    left join public.profiles p on p.id = coalesce(v_inv.last_sent_by, v_inv.invited_by)
   where r.id = v_inv.role_id;
end;
$$;

-- Acceptance: the delegation rule is evaluated again for the sender of the current link (MJ-1) ---------------
create or replace function public.accept_invitation(p_token_hash text, p_user_id uuid)
returns table (result text, tenant_slug text, membership_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_inv public.invitations;
  v_tenant public.tenants;
  v_user auth.users;
  v_membership public.memberships;
  v_sender uuid;
  v_deny text;
  v_detail text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_user_id is null then
    return query select 'invalid'::text, null::text, null::uuid;
    return;
  end if;
  select * into v_inv from public.invitations where token_hash = decode(p_token_hash, 'hex') for update;
  if not found then
    return query select 'invalid'::text, null::text, null::uuid;
    return;
  end if;
  select * into v_tenant from public.tenants where id = v_inv.tenant_id;
  select * into v_user from auth.users where id = p_user_id;
  v_sender := coalesce(v_inv.last_sent_by, v_inv.invited_by);

  if v_inv.status = 'accepted' then
    v_deny := 'used';
  elsif v_inv.status = 'revoked' then
    v_deny := 'revoked';
  elsif v_inv.status = 'expired' then
    v_deny := 'expired';
  elsif v_inv.expires_at <= now() then
    perform private.invitation_mark_expired(v_inv.id);
    v_deny := 'expired';
  elsif v_tenant.status not in ('trial', 'active') then
    v_deny := 'unavailable';
  elsif v_user.id is null or v_user.email_confirmed_at is null or lower(v_user.email) <> v_inv.email::text then
    v_deny := 'email_mismatch';
  elsif not exists (select 1 from public.roles r where r.id = v_inv.role_id and r.status = 'active')
     or (v_inv.branch_id is not null
         and not exists (select 1 from public.branches b where b.id = v_inv.branch_id and b.status = 'active')) then
    v_deny := 'unavailable';
  else
    -- The sender must still be allowed to delegate exactly this role/branch (demotion, departure, role edits).
    v_detail := private.invitation_refusal_for_user(v_sender, v_inv.tenant_id, v_inv.role_id, v_inv.branch_id);
    if v_detail is not null then
      v_deny := 'inviter_no_longer_authorised';
    end if;
  end if;

  if v_deny is null then
    select * into v_membership from public.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = p_user_id;
    if found and v_membership.status <> 'active' then
      v_deny := 'membership_inactive';
    end if;
  end if;

  if v_deny is not null then
    perform private.log_audit_event('invitation.accept_denied', v_inv.tenant_id, 'invitation', v_inv.id::text, 'denied',
                                    jsonb_strip_nulls(jsonb_build_object('reason', v_deny, 'sender_refusal', v_detail)),
                                    null, 'user', p_user_id);
    return query select v_deny, null::text, null::uuid;
    return;
  end if;

  if v_membership.id is not null then
    update public.invitations set status = 'accepted', accepted_at = now(), accepted_by = p_user_id,
           membership_id = v_membership.id
     where id = v_inv.id;
    perform private.log_audit_event('invitation.accepted', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
                                    jsonb_build_object('membership_id', v_membership.id, 'already_member', true),
                                    null, 'user', p_user_id);
    return query select 'already_member'::text, v_tenant.slug::text, v_membership.id;
    return;
  end if;

  insert into public.memberships (tenant_id, user_id, status, invitation_id, activated_at)
  values (v_inv.tenant_id, p_user_id, 'active', v_inv.id, now())
  returning * into v_membership;
  insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id, assigned_by)
  values (v_inv.tenant_id, v_membership.id, v_inv.role_id, v_inv.branch_id, v_sender);
  update public.invitations set status = 'accepted', accepted_at = now(), accepted_by = p_user_id,
         membership_id = v_membership.id
   where id = v_inv.id;
  update public.profiles
     set first_name = coalesce(first_name, v_inv.first_name), last_name = coalesce(last_name, v_inv.last_name)
   where id = p_user_id and (first_name is null or last_name is null);
  perform private.log_audit_event('invitation.accepted', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
                                  jsonb_build_object('membership_id', v_membership.id, 'role_id', v_inv.role_id,
                                                     'branch_id', v_inv.branch_id, 'sender', v_sender),
                                  null, 'user', p_user_id);
  return query select 'accepted'::text, v_tenant.slug::text, v_membership.id;
end;
$$;
