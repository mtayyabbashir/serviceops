-- FEAT-006 Invitations & onboarding (docs/USER_ONBOARDING.md, ADR-0004 option B,
-- docs/features/FEAT-006/TSD.md).
--
-- Security model
--  * An invitation carries a single-use, 256-bit random token. Only its SHA-256 hash is stored. The token
--    is generated INSIDE the database and written straight into the FEAT-007 outbox payload
--    (private.email_payloads, deleted once the email is sent or finally fails). No API caller, not even
--    the inviter, ever receives the token (D6-3): the inviter can't accept on the invitee's behalf.
--  * The invitation email is enqueued in the same transaction as the invitation (transactional outbox);
--    delivery happens after commit (D6-4).
--  * Writes go only through the SECURITY DEFINER functions below (no API write privileges). Each checks
--    `user.invite` with the shared helpers (MFA and D-07 included), the delegation rules (D6-1, D6-2),
--    rate limits, and writes audit events.
--  * Previewing and accepting by token are trusted-server operations (service_role only; PERMISSIONS.md
--    "Privileged operations"). Accepting creates the membership and the role assignment from the
--    invitation row only, in one transaction, under a row lock.
--  * Errors use SQLSTATE P0001 with stable message keys.

-- Table --------------------------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  -- Normalised (trimmed, lower case) at write time; citext for comparisons.
  email extensions.citext not null
    check (length(email) <= 254
           and email::text = lower(btrim(email::text))
           and email::text ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'),
  first_name text check (first_name is null or (length(first_name) between 1 and 80 and first_name !~ '[[:cntrl:]]')),
  last_name text check (last_name is null or (length(last_name) between 1 and 80 and last_name !~ '[[:cntrl:]]')),
  role_id uuid not null references public.roles (id) on delete restrict,
  branch_id uuid,
  personal_message text check (personal_message is null or length(personal_message) <= 500),
  invited_by uuid references auth.users (id) on delete set null,
  -- SHA-256 of the base64url token. The token itself is never stored.
  token_hash bytea not null check (length(token_hash) = 32),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  send_count integer not null default 1 check (send_count between 1 and 5),
  last_sent_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  membership_id uuid references public.memberships (id) on delete set null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  expired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invitations_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint invitations_tenant_id_id_key unique (tenant_id, id),
  constraint invitations_token_hash_key unique (token_hash),
  constraint invitations_accepted_consistency check ((status = 'accepted') = (accepted_at is not null)),
  constraint invitations_revoked_consistency check ((status = 'revoked') = (revoked_at is not null))
);
comment on table public.invitations is
  'FEAT-006 staff invitations. Token stored as SHA-256 only; writes only through invitation RPCs.';
-- One pending invitation per business and email (re-inviting after expiry/revoke is allowed).
create unique index invitations_one_pending_key on public.invitations (tenant_id, email) where status = 'pending';
create index invitations_tenant_created_idx on public.invitations (tenant_id, created_at desc);
create index invitations_pending_expiry_idx on public.invitations (expires_at) where status = 'pending';
create trigger invitations_updated_at before update on public.invitations
  for each row execute function private.set_updated_at();
alter table public.invitations enable row level security;

-- memberships.invitation_id was reserved by FEAT-002 for this table.
alter table public.memberships
  add constraint memberships_invitation_fk foreign key (invitation_id)
  references public.invitations (id) on delete set null;

-- Privileges: no API writes; viewers read every column except the token hash and the personal message.
revoke all on public.invitations from anon, authenticated;
grant select (id, tenant_id, email, first_name, last_name, role_id, branch_id, invited_by, status, expires_at,
              send_count, last_sent_at, accepted_at, revoked_at, expired_at, created_at, updated_at)
  on public.invitations to authenticated;

-- Visible to holders of `user.view` or `user.invite`: business-wide holders see every invitation of the
-- business; branch-scoped holders see invitations for their branches only (not organization roles).
create policy invitations_select on public.invitations for select to authenticated
  using (
    tenant_id in (select private.org_tenant_ids_with_permission('user.view'))
    or tenant_id in (select private.org_tenant_ids_with_permission('user.invite'))
    or branch_id in (select private.branch_ids_with_permission('user.view'))
    or branch_id in (select private.branch_ids_with_permission('user.invite'))
  );
create policy invitations_mfa_satisfied on public.invitations as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));

-- Helpers ---------------------------------------------------------------------------------------------
-- Single-line display text: trimmed, inner whitespace collapsed, no control/invisible characters.
create function private.invitation_clean_line(p_value text, p_max integer) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_value is null or btrim(p_value) = '' then null
    when p_value ~ '[[:cntrl:]\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]' then '!'
    when length(btrim(regexp_replace(p_value, '[[:space:]]+', ' ', 'g'))) > p_max then '!'
    else btrim(regexp_replace(p_value, '[[:space:]]+', ' ', 'g'))
  end;
$$;

-- Caller holds the system business_admin role business-wide in this tenant (USER_ONBOARDING §2:
-- the business_admin role is delegated only by Business Admins). MFA rules as everywhere else.
create function private.is_business_admin(tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.memberships m
      join public.tenants t on t.id = m.tenant_id
      join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.branch_id is null
      join public.roles r on r.id = mr.role_id and r.tenant_id is null and r.key = 'business_admin' and r.status = 'active'
     where m.user_id = auth.uid() and m.tenant_id = tenant and m.status = 'active'
       and t.status in ('trial', 'active')
       and private.mfa_satisfied()
       and private.permission_usable('user.invite'));
$$;

-- Delegation rule for invitations (D6-1, D6-2). Returns null when the caller may invite someone with this
-- role (and branch), otherwise the refusal key:
--  * organization roles: `user.invite` business-wide and EVERY permission of the role held business-wide
--    (FEAT-004 D4-9 rule, private.org_delegable_permissions);
--  * branch roles: an active branch of this business where the caller holds `user.invite`, and EVERY
--    permission of the role held at that branch (business-wide or through a grant for that branch), so the
--    new person never gets more at that branch than the inviter has there;
--  * the system business_admin role: only by a Business Admin.
create function private.invitation_refusal(p_tenant uuid, p_role_id uuid, p_branch_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.roles;
  v_codes text[];
begin
  if auth.uid() is null or p_tenant is null or not private.has_permission(p_tenant, 'user.invite') then
    return 'forbidden';
  end if;
  select * into v_role from public.roles
   where id = p_role_id and status = 'active' and (tenant_id is null or tenant_id = p_tenant);
  if not found then
    return 'invalid_role';
  end if;
  select coalesce(array_agg(permission_code), '{}') into v_codes
    from public.role_permissions where role_id = v_role.id;

  if v_role.scope = 'organization' then
    if p_branch_id is not null then
      return 'invalid_branch';
    end if;
    if not exists (select 1 from private.org_tenant_ids_with_permission('user.invite') t where t = p_tenant) then
      return 'role_not_delegable';
    end if;
    if exists (select 1 from unnest(v_codes) c
                where c not in (select d from private.org_delegable_permissions(p_tenant) d)) then
      return 'role_not_delegable';
    end if;
  else
    if p_branch_id is null then
      return 'branch_required';
    end if;
    if not exists (select 1 from public.branches b
                    where b.id = p_branch_id and b.tenant_id = p_tenant and b.status = 'active') then
      return 'invalid_branch';
    end if;
    if not private.has_branch_permission(p_tenant, p_branch_id, 'user.invite') then
      return 'branch_not_covered';
    end if;
    if exists (select 1 from unnest(v_codes) c where not private.has_branch_permission(p_tenant, p_branch_id, c)) then
      return 'role_not_delegable';
    end if;
  end if;

  if v_role.tenant_id is null and v_role.key = 'business_admin' and not private.is_business_admin(p_tenant) then
    return 'role_not_delegable';
  end if;
  return null;
end;
$$;

-- New token: 32 random bytes, base64url (43 characters). Returns the token and its SHA-256.
create function private.invitation_new_token(out token text, out token_hash bytea)
language plpgsql volatile set search_path = '' as $$
begin
  token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  token_hash := sha256(convert_to(token, 'UTF8'));
end;
$$;

-- Outbox messages for this invitation that have not been sent yet carry a dead token (after resend,
-- revoke or expiry): they are cancelled and their variables deleted.
create function private.invitation_cancel_queued_emails(p_invitation_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.email_messages
     set status = 'failed', status_changed_at = now(), failed_at = now(), locked_until = null,
         last_error = p_reason
   where related_type = 'invitation' and related_id = p_invitation_id and status = 'queued';
  delete from private.email_payloads p
   using public.email_messages m
   where m.id = p.message_id and m.related_type = 'invitation' and m.related_id = p_invitation_id
     and m.status in ('failed', 'suppressed');
end;
$$;

-- Enqueues the invitation email (FEAT-007 template `invitation`) with the raw token in the link. The link
-- origin comes from trusted server code; the renderer also refuses links to any other origin (D7-13).
create function private.invitation_enqueue_email(p_invitation public.invitations, p_token text, p_app_origin text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant_name text;
  v_role_name text;
  v_branch_name text;
  v_inviter text;
begin
  select name into v_tenant_name from public.tenants where id = p_invitation.tenant_id;
  select name into v_role_name from public.roles where id = p_invitation.role_id;
  select name into v_branch_name from public.branches where id = p_invitation.branch_id;
  select nullif(btrim(concat_ws(' ', first_name, last_name)), '') into v_inviter
    from public.profiles where id = p_invitation.invited_by;
  return public.email_enqueue(
    'invitation',
    p_invitation.email::text,
    jsonb_strip_nulls(jsonb_build_object(
      'businessName', left(v_tenant_name, 120),
      'inviterName', left(coalesce(v_inviter, 'Your administrator'), 120),
      'roleName', left(v_role_name || coalesce(' · ' || v_branch_name, ''), 80),
      'acceptUrl', p_app_origin || '/invite/' || p_token,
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

-- Marks one pending invitation expired (caller holds the row lock), with audit.
create function private.invitation_mark_expired(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  update public.invitations set status = 'expired', expired_at = now()
   where id = p_invitation_id and status = 'pending'
  returning tenant_id into v_tenant;
  if found then
    perform private.invitation_cancel_queued_emails(p_invitation_id, 'invitation_expired');
    perform private.log_audit_event('invitation.expired', v_tenant, 'invitation', p_invitation_id::text, 'success',
                                    '{}'::jsonb, null, 'system', null);
  end if;
end;
$$;

-- Membership state of an email address in a tenant: null (none), 'active', 'suspended' or 'deactivated'.
create function private.membership_status_for_email(p_tenant uuid, p_email text) returns text
language sql stable security definer set search_path = '' as $$
  select m.status from public.memberships m join auth.users u on u.id = m.user_id
   where m.tenant_id = p_tenant and lower(u.email) = lower(btrim(p_email))
   order by case m.status when 'active' then 0 when 'suspended' then 1 else 2 end
   limit 1;
$$;

-- Origin of the application (scheme, host, optional port; no path), supplied by trusted server code.
create function private.invitation_valid_origin(p_origin text) returns boolean
language sql immutable set search_path = '' as $$
  select p_origin is not null and p_origin ~ '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?$';
$$;

revoke all on function private.invitation_clean_line(text, integer), private.is_business_admin(uuid),
  private.invitation_refusal(uuid, uuid, uuid), private.invitation_new_token(),
  private.invitation_cancel_queued_emails(uuid, text), private.invitation_enqueue_email(public.invitations, text, text),
  private.invitation_mark_expired(uuid), private.membership_status_for_email(uuid, text),
  private.invitation_valid_origin(text)
  from public, anon, authenticated;

-- Authenticated RPCs ------------------------------------------------------------------------------------
-- Invite a person (FR-006-01..05). Returns the invitation id (never the token).
create function public.create_invitation(
  p_tenant_id uuid,
  p_email text,
  p_first_name text,
  p_last_name text,
  p_role_id uuid,
  p_branch_id uuid,
  p_message text,
  p_app_origin text,
  p_ttl_hours integer default 168
) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'user.invite') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('invite.create:' || v_uid::text, 20, 3600)
     or not private.rate_limit_hit('invite.tenant:' || p_tenant_id::text, 100, 86400) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if v_first = '!' or v_last = '!' then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_message is not null and (length(v_message) > 500 or v_message ~ '[\x01-\x09\x0b-\x1f\x7f]') then
    raise exception 'invalid_message' using errcode = 'P0001';
  end if;
  if not private.invitation_valid_origin(p_app_origin) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  v_refusal := private.invitation_refusal(p_tenant_id, p_role_id, p_branch_id);
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'P0001';
  end if;

  v_member := private.membership_status_for_email(p_tenant_id, v_email);
  if v_member = 'active' then
    raise exception 'already_member' using errcode = 'P0001';
  elsif v_member is not null then
    raise exception 'member_inactive' using errcode = 'P0001';  -- reactivation is FEAT-005 (D6-8)
  end if;

  -- A pending invitation past its expiry no longer blocks a new one.
  for v_stale in
    select id from public.invitations
     where tenant_id = p_tenant_id and email = v_email::extensions.citext and status = 'pending' and expires_at <= now()
     for update
  loop
    perform private.invitation_mark_expired(v_stale);
  end loop;
  if exists (select 1 from public.invitations
              where tenant_id = p_tenant_id and email = v_email::extensions.citext and status = 'pending') then
    raise exception 'invitation_pending' using errcode = 'P0001';
  end if;

  select * into v_token from private.invitation_new_token();
  begin
    insert into public.invitations (tenant_id, email, first_name, last_name, role_id, branch_id, personal_message,
                                    invited_by, token_hash, expires_at)
    values (p_tenant_id, v_email, v_first, v_last, p_role_id, p_branch_id, v_message, v_uid, v_token.token_hash,
            now() + make_interval(hours => least(greatest(coalesce(p_ttl_hours, 168), 1), 720)))
    returning * into v_row;
  exception when unique_violation then
    raise exception 'invitation_pending' using errcode = 'P0001';  -- concurrent duplicate
  end;

  perform private.invitation_enqueue_email(v_row, v_token.token, p_app_origin);
  perform private.log_audit_event('invitation.created', p_tenant_id, 'invitation', v_row.id::text, 'success',
    jsonb_build_object('role_id', v_row.role_id, 'branch_id', v_row.branch_id, 'expires_at', v_row.expires_at));
  return v_row.id;
end;
$$;
comment on function public.create_invitation(uuid, text, text, text, uuid, uuid, text, text, integer) is
  'SECURITY DEFINER (FEAT-006): user.invite + delegation checked inside; token generated here and only emailed.';

-- Resend (FR-006-07): new token (old link stops working), new expiry, at most 5 sends, 1 per 10 minutes.
create function public.resend_invitation(p_invitation_id uuid, p_app_origin text, p_ttl_hours integer default 168)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invitations;
  v_refusal text;
  v_token record;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if v_uid is null or not found or not private.has_permission(v_inv.tenant_id, 'user.invite') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('invite.resend:' || v_uid::text, 30, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if not private.invitation_valid_origin(p_app_origin) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- Issuing a new link is a new delegation: the same rules as creating it.
  v_refusal := private.invitation_refusal(v_inv.tenant_id, v_inv.role_id, v_inv.branch_id);
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'P0001';
  end if;

  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if v_inv.status <> 'pending' then
    raise exception 'invitation_not_pending' using errcode = 'P0001';
  end if;
  if v_inv.send_count >= 5 then
    raise exception 'resend_limit' using errcode = 'P0001';
  end if;
  if v_inv.last_sent_at > now() - interval '10 minutes' then
    raise exception 'resend_too_soon' using errcode = 'P0001';
  end if;
  if private.membership_status_for_email(v_inv.tenant_id, v_inv.email::text) is not null then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  perform private.invitation_cancel_queued_emails(v_inv.id, 'invitation_resent');
  select * into v_token from private.invitation_new_token();
  update public.invitations
     set token_hash = v_token.token_hash, send_count = send_count + 1, last_sent_at = now(),
         expires_at = now() + make_interval(hours => least(greatest(coalesce(p_ttl_hours, 168), 1), 720))
   where id = v_inv.id
  returning * into v_inv;
  perform private.invitation_enqueue_email(v_inv, v_token.token, p_app_origin);
  perform private.log_audit_event('invitation.resent', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('send_count', v_inv.send_count, 'expires_at', v_inv.expires_at));
  return v_inv.expires_at;
end;
$$;
comment on function public.resend_invitation(uuid, text, integer) is
  'SECURITY DEFINER (FEAT-006): rotates the token; user.invite + delegation checked inside.';

-- Revoke (FR-006-08): needs `user.invite` where the invitation applies (business-wide for organization
-- roles, the invitation's branch for branch roles).
create function public.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invitations;
begin
  select * into v_inv from public.invitations where id = p_invitation_id;
  if v_uid is null or not found or not (
       case when v_inv.branch_id is null
            then exists (select 1 from private.org_tenant_ids_with_permission('user.invite') t where t = v_inv.tenant_id)
            else private.has_branch_permission(v_inv.tenant_id, v_inv.branch_id, 'user.invite') end) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('invite.revoke:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if v_inv.status <> 'pending' then
    raise exception 'invitation_not_pending' using errcode = 'P0001';
  end if;
  update public.invitations set status = 'revoked', revoked_at = now(), revoked_by = v_uid where id = v_inv.id;
  perform private.invitation_cancel_queued_emails(v_inv.id, 'invitation_revoked');
  perform private.log_audit_event('invitation.revoked', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('role_id', v_inv.role_id, 'branch_id', v_inv.branch_id));
end;
$$;
comment on function public.revoke_invitation(uuid) is 'SECURITY DEFINER (FEAT-006): user.invite at the invitation scope checked inside.';

-- Team page list (FR-006-06): invitations the caller may see (same rule as the select policy), with the
-- latest delivery status, display names, and whether the caller may resend/revoke it.
create function public.list_invitations(p_tenant_id uuid)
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
  ), org_invite as (
    select exists (select 1 from private.org_tenant_ids_with_permission('user.invite') t where t = p_tenant_id) as ok
  ), branch_view as (
    select id from private.branch_ids_with_permission('user.view') id
    union select id from private.branch_ids_with_permission('user.invite') id
  ), branch_invite as (
    select id from private.branch_ids_with_permission('user.invite') id
  )
  select i.id, i.email::text, i.first_name, i.last_name, i.role_id, r.name, i.branch_id, b.name,
         case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
         i.expires_at, i.send_count, i.last_sent_at, i.created_at, i.accepted_at, i.revoked_at,
         nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
         (select m.status from public.email_messages m
           where m.related_type = 'invitation' and m.related_id = i.id
           order by m.created_at desc limit 1),
         (i.status = 'pending'
          and case when i.branch_id is null then (select ok from org_invite)
                   else i.branch_id in (select id from branch_invite) end)
    from public.invitations i
    join public.roles r on r.id = i.role_id
    left join public.branches b on b.id = i.branch_id
    left join public.profiles p on p.id = i.invited_by
   where i.tenant_id = p_tenant_id
     and private.mfa_satisfied()
     and ((select ok from org_view) or i.branch_id in (select id from branch_view))
     and (i.status = 'pending' or i.updated_at > now() - interval '30 days')
   order by (i.status = 'pending') desc, i.created_at desc
   limit 200;
$$;
comment on function public.list_invitations(uuid) is
  'SECURITY DEFINER (FEAT-006): invitations visible to user.view / user.invite holders (branch scope respected).';

-- What the invite dialog may offer (FR-006-02): role (+ branch for branch roles) combinations that pass
-- exactly the same rule as create_invitation.
create function public.invitable_roles(p_tenant_id uuid)
returns table (role_id uuid, role_name text, scope text, branch_id uuid, branch_name text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.scope, b.id, b.name
    from public.roles r
    left join public.branches b on r.scope = 'branch' and b.tenant_id = p_tenant_id and b.status = 'active'
   where r.status = 'active'
     and (r.tenant_id is null or r.tenant_id = p_tenant_id)
     and (r.scope = 'organization' or b.id is not null)
     and private.has_permission(p_tenant_id, 'user.invite')
     and private.invitation_refusal(p_tenant_id, r.id, b.id) is null
   order by r.tenant_id nulls first, r.name, b.name;
$$;
comment on function public.invitable_roles(uuid) is
  'SECURITY DEFINER (FEAT-006): role/branch choices the caller may delegate (same rule as create_invitation).';

revoke all on function public.create_invitation(uuid, text, text, text, uuid, uuid, text, text, integer),
  public.resend_invitation(uuid, text, integer), public.revoke_invitation(uuid), public.list_invitations(uuid),
  public.invitable_roles(uuid)
  from public, anon;
grant execute on function public.create_invitation(uuid, text, text, text, uuid, uuid, text, text, integer),
  public.resend_invitation(uuid, text, integer), public.revoke_invitation(uuid), public.list_invitations(uuid),
  public.invitable_roles(uuid)
  to authenticated;

-- Trusted server (service_role) -------------------------------------------------------------------
-- What /invite/[token] shows (GET, no side effects). Details only for a pending, unexpired invitation;
-- every other case answers only its state (no detail about the email or the business).
-- account_state: 'none' (no account for the email), 'needs_setup' (account without password or
-- authenticator, e.g. created by an earlier acceptance attempt), 'existing' (must sign in).
create function public.invitation_preview(p_token_hash text)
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
  select * into v_user from auth.users u where lower(u.email) = v_inv.email::text limit 1;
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
    left join public.profiles p on p.id = v_inv.invited_by
   where r.id = v_inv.role_id;
end;
$$;
comment on function public.invitation_preview(text) is
  'SECURITY DEFINER (FEAT-006): accept page preview by token hash; service_role only.';

-- Acceptance (FR-006-10..13). The server passes the token hash and the id of the Supabase Auth user it has
-- verified (session for an existing account, or the account it just created). Business refusals are
-- returned (and audited as invitation.accept_denied), not raised, so the audit survives.
-- Results: accepted, already_member, invalid, expired, revoked, used, email_mismatch, membership_inactive,
-- unavailable.
create function public.accept_invitation(p_token_hash text, p_user_id uuid)
returns table (result text, tenant_slug text, membership_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_inv public.invitations;
  v_tenant public.tenants;
  v_user auth.users;
  v_membership public.memberships;
  v_deny text;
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
         and not exists (select 1 from public.branches b where b.id = v_inv.branch_id and b.status = 'active'))
     or not exists (select 1 from public.memberships m
                     where m.tenant_id = v_inv.tenant_id and m.user_id = v_inv.invited_by and m.status = 'active') then
    -- Role archived, branch suspended, or the inviter no longer an active member (D6-9).
    v_deny := 'unavailable';
  end if;

  if v_deny is null then
    select * into v_membership from public.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = p_user_id;
    if found and v_membership.status <> 'active' then
      v_deny := 'membership_inactive';
    end if;
  end if;

  if v_deny is not null then
    perform private.log_audit_event('invitation.accept_denied', v_inv.tenant_id, 'invitation', v_inv.id::text, 'denied',
                                    jsonb_build_object('reason', v_deny), null, 'user', p_user_id);
    return query select v_deny, null::text, null::uuid;
    return;
  end if;

  if v_membership.id is not null then
    -- Already an active member (e.g. added meanwhile): the invitation is used up, nothing else changes.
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
  values (v_inv.tenant_id, v_membership.id, v_inv.role_id, v_inv.branch_id, v_inv.invited_by);
  update public.invitations set status = 'accepted', accepted_at = now(), accepted_by = p_user_id,
         membership_id = v_membership.id
   where id = v_inv.id;
  -- Display names from the invitation for a new person (never overwrites names they chose).
  update public.profiles
     set first_name = coalesce(first_name, v_inv.first_name), last_name = coalesce(last_name, v_inv.last_name)
   where id = p_user_id and (first_name is null or last_name is null);
  perform private.log_audit_event('invitation.accepted', v_inv.tenant_id, 'invitation', v_inv.id::text, 'success',
                                  jsonb_build_object('membership_id', v_membership.id, 'role_id', v_inv.role_id,
                                                     'branch_id', v_inv.branch_id),
                                  null, 'user', p_user_id);
  return query select 'accepted'::text, v_tenant.slug::text, v_membership.id;
end;
$$;
comment on function public.accept_invitation(text, uuid) is
  'SECURITY DEFINER (FEAT-006): single-use acceptance under row lock; service_role only (server verified the user).';

-- Expiry job (FR-006-09): pending invitations past expires_at become expired. Run by the outbox worker.
create function public.expire_invitations() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from public.invitations where status = 'pending' and expires_at <= now()
     order by expires_at limit 500 for update skip locked
  loop
    perform private.invitation_mark_expired(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function public.expire_invitations() is 'SECURITY DEFINER (FEAT-006): expiry job; service_role only.';

revoke all on function public.invitation_preview(text), public.accept_invitation(text, uuid),
  public.expire_invitations() from public, anon, authenticated;
grant execute on function public.invitation_preview(text), public.accept_invitation(text, uuid),
  public.expire_invitations() to service_role;
