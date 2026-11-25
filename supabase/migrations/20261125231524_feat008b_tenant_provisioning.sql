-- FEAT-008b "Onboard new business" (docs/features/FEAT-008b, USER_ONBOARDING.md §7, D-14).
--
-- Security model
--  * public.provision_tenant(...) is a platform-only SECURITY DEFINER function (aal2 + verified factor +
--    active grant through private.is_platform_admin()). In ONE transaction it creates the business (slug
--    generated here, unique normalised name, settings valid under the FEAT-010 CHECK), its first branch,
--    an optional starter service and resource (FEAT-011 tables and rules), and a `business_admin` invitation
--    for the owner. Any failure rolls everything back (P0001 error keys).
--  * The owner invitation reuses FEAT-006: token generated in the database, only its SHA-256 stored, the
--    email enqueued in the FEAT-007 outbox in the same transaction (delivered after commit), link origin and
--    TTL from private.app_settings (set by trusted server code through invitation_configure).
--  * The platform admin does NOT become a member (D8-5). Because they are not a member, FEAT-006's
--    acceptance rule ("the sender can still delegate this role") would refuse the invitation; acceptance
--    therefore also accepts an owner invitation issued by the platform while its sender still holds an
--    active platform grant (D8b-4). Invitations are marked `issued_by_platform`.
--  * Double submits: the wizard sends a request id; a replay by the same admin returns the business
--    created by the first call (D8b-6).
--  * Audited: platform.tenant.provisioned, invitation.created (actor type platform_admin),
--    platform.owner_invitation.resent. Rate limited per admin.

-- 1. Invitation origin -------------------------------------------------------------------------------------
alter table public.invitations add column issued_by_platform boolean not null default false;
comment on column public.invitations.issued_by_platform is
  'FEAT-008b: owner invitation created by the platform (provision_tenant / platform resend).';

-- 2. Idempotency of the wizard (D8b-6) --------------------------------------------------------------------
create table private.tenant_provisioning_requests (
  request_id uuid primary key,
  requested_by uuid not null references auth.users (id) on delete cascade,
  tenant_id uuid references public.tenants (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table private.tenant_provisioning_requests enable row level security;
revoke all on private.tenant_provisioning_requests from public, anon, authenticated;

-- 3. Helpers ------------------------------------------------------------------------------------------------
-- An active platform grant for a user (no session rules: used at acceptance, where the sender is not signed in).
create function private.is_active_platform_user(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (
    select 1 from public.platform_admins pa join auth.users u on u.id = pa.user_id
     where pa.user_id = p_user and pa.revoked_at is null and u.deleted_at is null
       and (u.banned_until is null or u.banned_until < now()));
$$;

-- Industries offered by the wizard (prototype INDUSTRIES).
create function private.onboarding_industries() returns text[]
language sql immutable set search_path = '' as $$
  select array['Dental Clinic', 'Aesthetic Clinic', 'Physiotherapy', 'Salon & Spa', 'Fitness Studio', 'Consultancy',
               'Automotive', 'Sports Facility', 'Education', 'Photography', 'Other']::text[];
$$;

-- URL slug from a business name: ASCII letters/digits, single dashes, 3–40 characters, unique (suffix -2, -3…).
create function private.tenant_slug_for(p_name text) returns text
language plpgsql stable set search_path = '' as $$
declare
  v_base text := btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '-');
  v_slug text;
  i integer := 1;
begin
  v_base := btrim(left(v_base, 40), '-');
  if length(v_base) < 3 then
    v_base := btrim(concat_ws('-', nullif(v_base, ''), 'business'), '-');
  end if;
  v_slug := v_base;
  while exists (select 1 from public.tenants t where t.slug = v_slug::extensions.citext) loop
    i := i + 1;
    if i > 50 then
      v_slug := v_base || '-' || substr(md5(gen_random_uuid()::text), 1, 6);
      exit;
    end if;
    v_slug := v_base || '-' || i::text;
  end loop;
  return v_slug;
end;
$$;

-- Who an invitee sees as the sender: the platform appears as "The ServiceOps team" (D8b-5).
create function private.invitation_sender_label(p_invitation public.invitations) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_invitation.issued_by_platform and not exists (
           select 1 from public.memberships m
            where m.tenant_id = p_invitation.tenant_id
              and m.user_id = coalesce(p_invitation.last_sent_by, p_invitation.invited_by))
      then 'The ServiceOps team'
    else (select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p
           where p.id = coalesce(p_invitation.last_sent_by, p_invitation.invited_by))
  end;
$$;

revoke all on function private.is_active_platform_user(uuid), private.onboarding_industries(),
  private.tenant_slug_for(text), private.invitation_sender_label(public.invitations)
  from public, anon, authenticated;

-- 4. Provisioning -------------------------------------------------------------------------------------------
create function public.provision_tenant(
  p_request_id uuid,
  p_name text,
  p_industry text,
  p_contact_phone text,
  p_owner_email text,
  p_owner_first_name text,
  p_owner_last_name text,
  p_plan text,
  p_branch_name text,
  p_city text,
  p_address text,
  p_opens_at time,
  p_closes_at time,
  p_service_name text,
  p_service_minutes integer,
  p_service_price_paisa bigint,
  p_resource_type text
) returns table (result text, tenant_id uuid, tenant_slug text, invitation_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_line(p_name);
  v_industry text := btrim(coalesce(p_industry, ''));
  v_phone text := nullif(btrim(coalesce(p_contact_phone, '')), '');
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
  v_first text := private.invitation_clean_line(p_owner_first_name, 80);
  v_last text := private.invitation_clean_line(p_owner_last_name, 80);
  v_branch_name text := private.clean_line(p_branch_name);
  v_city text := private.clean_line(p_city);
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
  v_service_name text;
  v_type_name text;
  v_existing private.tenant_provisioning_requests;
  v_inserted uuid;
  v_constraint text;
  v_tenant public.tenants;
  v_branch_id uuid;
  v_service_id uuid;
  v_resource_id uuid;
  v_type_id uuid;
  v_token record;
  v_inv public.invitations;
begin
  if v_uid is null or not private.is_platform_admin() then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_request_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- Double submit: the first call's business is returned (a concurrent duplicate waits on the key).
  insert into private.tenant_provisioning_requests (request_id, requested_by)
  values (p_request_id, v_uid)
  on conflict (request_id) do nothing
  returning request_id into v_inserted;
  if v_inserted is null then
    select * into v_existing from private.tenant_provisioning_requests where request_id = p_request_id;
    if v_existing.requested_by <> v_uid or v_existing.tenant_id is null then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    return query
      select 'already_provisioned'::text, t.id, t.slug::text,
             (select i.id from public.invitations i where i.tenant_id = t.id and i.issued_by_platform
               order by i.created_at limit 1)
        from public.tenants t where t.id = v_existing.tenant_id;
    return;
  end if;

  -- Identity (step 1) ---------------------------------------------------------------------------------
  if v_name is null or length(v_name) not between 2 and 120 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if private.is_reserved_business_name(v_name) then
    raise exception 'business_name_reserved' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.tenants t
              where t.name_normalized = lower(regexp_replace(btrim(v_name), '\s+', ' ', 'g'))) then
    raise exception 'business_name_taken' using errcode = 'P0001';
  end if;
  if not (v_industry = any (private.onboarding_industries())) then
    raise exception 'invalid_industry' using errcode = 'P0001';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9+()\- ]{6,20}$' then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  if length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if v_first is null or v_first = '!' or v_last = '!' then
    raise exception 'invalid_owner_name' using errcode = 'P0001';
  end if;
  -- Platform admins don't become members of the businesses they onboard (D8-5, D8b-7).
  if exists (select 1 from public.platform_admins pa join auth.users u on u.id = pa.user_id
              where pa.revoked_at is null and u.email = v_email) then
    raise exception 'owner_is_platform_admin' using errcode = 'P0001';
  end if;

  -- Operations (step 2) -------------------------------------------------------------------------------
  if p_plan is null or p_plan not in ('starter', 'growth', 'enterprise') then
    raise exception 'invalid_plan' using errcode = 'P0001';
  end if;
  if v_branch_name is null or length(v_branch_name) not between 2 and 120 then
    raise exception 'invalid_branch_name' using errcode = 'P0001';
  end if;
  if v_city is null or length(v_city) not between 2 and 80 then
    raise exception 'invalid_city' using errcode = 'P0001';
  end if;
  if v_address is not null and (length(v_address) > 300 or private.has_hidden_chars(v_address)) then
    raise exception 'invalid_address' using errcode = 'P0001';
  end if;
  if p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at       -- BR-WF-06
     or date_trunc('minute', p_opens_at::interval) <> p_opens_at::interval
     or date_trunc('minute', p_closes_at::interval) <> p_closes_at::interval then
    raise exception 'invalid_hours' using errcode = 'P0001';
  end if;

  -- Starter service / resource (step 3, optional; FEAT-011 rules) ------------------------------------
  if nullif(btrim(coalesce(p_service_name, '')), '') is not null then
    v_service_name := private.catalog_clean_name(p_service_name, 2, 80, 'invalid_service_name');
    if p_service_minutes is null or p_service_minutes not between 5 and 600 or p_service_minutes % 5 <> 0 then
      raise exception 'invalid_duration' using errcode = 'P0001';
    end if;
    if p_service_price_paisa is null or p_service_price_paisa not between 0 and 1000000000 then
      raise exception 'invalid_price' using errcode = 'P0001';
    end if;
  end if;
  if nullif(btrim(coalesce(p_resource_type, '')), '') is not null then
    v_type_name := private.catalog_clean_name(p_resource_type, 2, 40, 'invalid_resource_type');
  end if;

  if not private.rate_limit_hit('platform.tenant.provision:' || v_uid::text, 20, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Writes (one transaction) ---------------------------------------------------------------------------
  begin
    insert into public.tenants (slug, name, industry, plan, status, contact_phone, settings, created_by)
    values (private.tenant_slug_for(v_name), v_name, v_industry, p_plan, 'trial', v_phone,
            private.tenant_settings_defaults() || jsonb_build_object(
              'default_opens_at', to_char(p_opens_at, 'HH24:MI'),
              'default_closes_at', to_char(p_closes_at, 'HH24:MI')),
            v_uid)
    returning * into v_tenant;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'tenants_name_normalized_key' then
      raise exception 'business_name_taken' using errcode = 'P0001';
    end if;
    raise exception 'try_again' using errcode = 'P0001';    -- concurrent slug: the admin retries
  end;
  update private.tenant_provisioning_requests set tenant_id = v_tenant.id where request_id = p_request_id;

  insert into public.branches (tenant_id, name, city, address, phone, opens_at, closes_at, status)
  values (v_tenant.id, v_branch_name, v_city, v_address, v_phone, p_opens_at, p_closes_at, 'active')
  returning id into v_branch_id;

  if v_type_name is not null then
    v_type_id := private.catalog_resource_type_id(v_tenant.id, v_type_name, true);
    insert into public.resources (tenant_id, branch_id, resource_type_id, name, capacity, status, created_by)
    values (v_tenant.id, v_branch_id, v_type_id, v_type_name || ' 01', 1, 'active', v_uid)
    returning id into v_resource_id;
  end if;
  if v_service_name is not null then
    insert into public.services (tenant_id, category_id, name, duration_minutes, price_paisa, online_bookable,
                                 status, created_by)
    values (v_tenant.id, private.catalog_category_id(v_tenant.id, 'General', true), v_service_name,
            p_service_minutes, p_service_price_paisa, true, 'active', v_uid)
    returning id into v_service_id;
    insert into public.service_branches (tenant_id, service_id, branch_id) values (v_tenant.id, v_service_id, v_branch_id);
    if v_type_id is not null then
      insert into public.service_resource_requirements (tenant_id, service_id, resource_type_id)
      values (v_tenant.id, v_service_id, v_type_id);
    end if;
  end if;

  select * into v_token from private.invitation_new_token();
  insert into public.invitations (tenant_id, email, first_name, last_name, role_id, branch_id, invited_by, last_sent_by,
                                  token_hash, expires_at, issued_by_platform)
  values (v_tenant.id, v_email, v_first, v_last,
          (select r.id from public.roles r where r.tenant_id is null and r.key = 'business_admin'),
          null, v_uid, v_uid, v_token.token_hash, now() + private.invitation_ttl(), true)
  returning * into v_inv;
  perform private.invitation_enqueue_email(v_inv, v_token.token);

  perform private.log_audit_event('platform.tenant.provisioned', v_tenant.id, 'tenant', v_tenant.id::text, 'success',
    jsonb_strip_nulls(jsonb_build_object(
      'name', v_tenant.name, 'slug', v_tenant.slug, 'industry', v_tenant.industry, 'plan', v_tenant.plan,
      'status', v_tenant.status, 'branch_id', v_branch_id, 'service_id', v_service_id,
      'resource_id', v_resource_id, 'invitation_id', v_inv.id, 'request_id', p_request_id)),
    null, 'platform_admin', v_uid);
  perform private.log_audit_event('invitation.created', v_tenant.id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('role_id', v_inv.role_id, 'branch_id', null, 'expires_at', v_inv.expires_at, 'via', 'platform'),
    null, 'platform_admin', v_uid);

  return query select 'provisioned'::text, v_tenant.id, v_tenant.slug::text, v_inv.id;
end;
$$;
comment on function public.provision_tenant(uuid, text, text, text, text, text, text, text, text, text, text, time, time,
  text, integer, bigint, text) is
  'SECURITY DEFINER (FEAT-008b): aal2 platform admins only; business + branch + optional starter service/resource + owner invitation in one transaction; idempotent per request id; audited.';

-- 5. Resend the owner invitation (FR-008b-06) ---------------------------------------------------------------
-- Returns 'resent' or a refusal key. A pending link is rotated (FEAT-006 limits: 5 sends, 1 per 10 minutes);
-- an expired or revoked one is re-issued to the same address as long as nobody owns the business yet.
create function public.platform_resend_owner_invitation(p_tenant_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tenant public.tenants;
  v_inv public.invitations;
  v_token record;
  v_reissued boolean := false;
begin
  if v_uid is null or not private.is_platform_admin() then
    return 'forbidden';
  end if;
  if not private.rate_limit_hit('platform.invite.resend:' || v_uid::text, 30, 3600) then
    return 'rate_limited';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id for no key update;
  if not found then
    return 'not_found';
  end if;
  if v_tenant.status not in ('trial', 'active') then
    return 'tenant_unavailable';
  end if;
  if exists (select 1 from public.memberships m where m.tenant_id = p_tenant_id
              and private.user_is_business_admin(m.user_id, p_tenant_id)) then
    return 'owner_already_active';
  end if;
  select * into v_inv from public.invitations i
   where i.tenant_id = p_tenant_id and i.issued_by_platform
   order by i.created_at desc limit 1 for update;
  if not found then
    return 'not_found';
  end if;
  if v_inv.status = 'accepted' then
    return 'owner_already_active';
  end if;
  if private.membership_status_for_email(p_tenant_id, v_inv.email::text) is not null then
    return 'already_member';
  end if;
  if v_inv.status = 'pending' and v_inv.expires_at <= now() then
    perform private.invitation_mark_expired(v_inv.id);
    v_inv.status := 'expired';
  end if;

  select * into v_token from private.invitation_new_token();
  if v_inv.status = 'pending' then
    if v_inv.send_count >= 5 then
      return 'resend_limit';
    end if;
    if v_inv.last_sent_at > now() - interval '10 minutes' then
      return 'resend_too_soon';
    end if;
    perform private.invitation_cancel_queued_emails(v_inv.id, 'invitation_resent');
    update public.invitations
       set token_hash = v_token.token_hash, send_count = send_count + 1, last_sent_at = now(), last_sent_by = v_uid,
           expires_at = now() + private.invitation_ttl()
     where id = v_inv.id
    returning * into v_inv;
  else
    -- Expired or revoked: a new invitation to the same owner (only one pending per business and email).
    if exists (select 1 from public.invitations i where i.tenant_id = p_tenant_id
                and i.email = v_inv.email and i.status = 'pending') then
      return 'invitation_pending';
    end if;
    insert into public.invitations (tenant_id, email, first_name, last_name, role_id, branch_id, invited_by,
                                    last_sent_by, token_hash, expires_at, issued_by_platform)
    values (p_tenant_id, v_inv.email, v_inv.first_name, v_inv.last_name, v_inv.role_id, null, v_uid, v_uid,
            v_token.token_hash, now() + private.invitation_ttl(), true)
    returning * into v_inv;
    v_reissued := true;
  end if;
  perform private.invitation_enqueue_email(v_inv, v_token.token);
  perform private.log_audit_event('platform.owner_invitation.resent', p_tenant_id, 'invitation', v_inv.id::text, 'success',
    jsonb_build_object('send_count', v_inv.send_count, 'expires_at', v_inv.expires_at, 'reissued', v_reissued),
    null, 'platform_admin', v_uid);
  return 'resent';
end;
$$;
comment on function public.platform_resend_owner_invitation(uuid) is
  'SECURITY DEFINER (FEAT-008b): aal2 platform admins only; rotates or re-issues the owner invitation of a business without an owner; audited.';

-- 6. Directory: + owner invitation state (FR-008b-05) -------------------------------------------------------
drop function public.platform_tenant_directory();
create function public.platform_tenant_directory()
returns table (
  tenant_id uuid, slug text, name text, industry text, plan text, status text,
  created_at timestamptz, updated_at timestamptz,
  branch_count integer, member_count integer, owners jsonb, owner_invitation jsonb
)
language sql stable security definer set search_path = '' as $$
  select t.id, t.slug::text, t.name, t.industry, t.plan, t.status, t.created_at, t.updated_at,
         (select count(*)::integer from public.branches b where b.tenant_id = t.id),
         (select count(*)::integer from public.memberships m where m.tenant_id = t.id and m.status = 'active'),
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'name', nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
                    'email', u.email) order by u.email)
             from public.memberships m
             join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
             join public.roles r on r.id = mr.role_id and r.tenant_id is null and r.key = 'business_admin'
             join auth.users u on u.id = m.user_id
             left join public.profiles p on p.id = m.user_id
            where m.tenant_id = t.id and m.status <> 'deactivated'), '[]'::jsonb),
         (select jsonb_build_object(
                   'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
                   'email', i.email::text,
                   'name', nullif(btrim(concat_ws(' ', i.first_name, i.last_name)), ''),
                   'expiresAt', i.expires_at, 'lastSentAt', i.last_sent_at, 'sendCount', i.send_count,
                   'delivery', (select em.status from public.email_messages em
                                 where em.related_type = 'invitation' and em.related_id = i.id
                                 order by em.created_at desc limit 1))
            from public.invitations i
           where i.tenant_id = t.id and i.issued_by_platform
           order by i.created_at desc limit 1)
    from public.tenants t
   where private.is_platform_admin()
   order by t.created_at desc, t.name;
$$;
comment on function public.platform_tenant_directory() is
  'SECURITY DEFINER (FEAT-008): business directory for aal2 platform admins; tenant metadata, owner contact and owner-invitation state only.';

revoke all on function public.provision_tenant(uuid, text, text, text, text, text, text, text, text, text, text, time,
  time, text, integer, bigint, text), public.platform_resend_owner_invitation(uuid), public.platform_tenant_directory()
  from public, anon;
grant execute on function public.provision_tenant(uuid, text, text, text, text, text, text, text, text, text, text, time,
  time, text, integer, bigint, text), public.platform_resend_owner_invitation(uuid), public.platform_tenant_directory()
  to authenticated;

-- 7. FEAT-006 functions that learn about platform-issued owner invitations ------------------------------------

-- Email: the platform is shown as "The ServiceOps team" (D8b-5). Otherwise unchanged from FEAT-006.
create or replace function private.invitation_enqueue_email(p_invitation public.invitations, p_token text) returns uuid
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
  v_inviter := private.invitation_sender_label(p_invitation);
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


-- Preview: same sender label.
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
         private.invitation_sender_label(v_inv),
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
   where r.id = v_inv.role_id;
end;
$$;


-- Acceptance: unchanged from FEAT-006 hardening except the platform sender rule (D8b-4).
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
    -- FEAT-008b (D8b-4): an owner invitation issued by the platform stays valid while its sender (not a
    -- member) still holds an active platform grant.
    if v_detail is not null and v_inv.issued_by_platform and v_inv.branch_id is null
       and exists (select 1 from public.roles r where r.id = v_inv.role_id and r.tenant_id is null and r.key = 'business_admin')
       and private.is_active_platform_user(v_sender) then
      v_detail := null;
    end if;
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
