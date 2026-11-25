-- FEAT-008a Stage 8 hardening (independent review M1, M2, m1, m5; docs/features/FEAT-008/VERIFICATION.md).
-- Forward-only: the FEAT-008a migration is unchanged.

-- M1 (D8-7): platform access needs a verified authenticator as well as an aal2 session, so a token
-- issued before the factor was removed no longer opens platform data.
create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and private.has_verified_factor()
     and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.revoked_at is null);
$$;

-- M2 (D8-8): platform admins see platform-level events (no tenant: sign-in and platform actions) and
-- platform actions about a tenant, never a business's internal audit trail.
drop policy audit_events_select on public.audit_events;
create policy audit_events_select on public.audit_events for select to authenticated
  using (
    tenant_id in (select private.tenant_ids_with_permission('audit.view'))
    or ((select private.is_platform_admin()) and (tenant_id is null or action like 'platform.%'))
  );

-- m5: refuse banned/deleted users; record when a revoked grant is restored.
create or replace function public.bootstrap_platform_admin(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_previous timestamptz;
begin
  if p_user_id is null or not exists (
       select 1 from auth.users u
        where u.id = p_user_id and u.deleted_at is null
          and (u.banned_until is null or u.banned_until < now())) then
    raise exception 'unknown_user' using errcode = 'P0001';
  end if;
  lock table public.platform_admins in exclusive mode;
  if exists (select 1 from public.platform_admins where revoked_at is null) then
    raise exception 'platform_admin_exists' using errcode = 'P0001';
  end if;
  select revoked_at into v_previous from public.platform_admins where user_id = p_user_id;
  insert into public.platform_admins (user_id) values (p_user_id)
  on conflict (user_id) do update set revoked_at = null, granted_at = now(), granted_by = null;
  perform private.log_audit_event('platform.admin.bootstrapped', null, 'user', p_user_id::text, 'success',
    case when v_previous is null then '{}'::jsonb
         else jsonb_build_object('restored_grant_revoked_at', v_previous) end,
    null, 'system', null);
end;
$$;

-- m1: line breaks in the reason are collapsed to spaces instead of being refused.
create or replace function public.platform_update_tenant(
  p_tenant_id uuid,
  p_plan text,
  p_status text,
  p_reason text,
  p_expected_updated_at timestamptz
) returns public.tenants
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.tenants;
  v_new public.tenants;
  v_reason text := nullif(btrim(regexp_replace(coalesce(p_reason, ''), '[[:space:]]+', ' ', 'g')), '');
begin
  if v_uid is null or not private.is_platform_admin() then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_plan is null or p_plan not in ('starter', 'growth', 'enterprise')
     or p_status is null or p_status not in ('trial', 'active', 'suspended', 'closed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_reason is not null and (length(v_reason) > 500 or v_reason ~ '[[:cntrl:]]') then
    raise exception 'invalid_reason' using errcode = 'P0001';
  end if;

  select * into v_old from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_expected_updated_at is null or v_old.updated_at <> p_expected_updated_at then
    raise exception 'tenant_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.status = 'closed' or (p_status <> v_old.status and not (
       (v_old.status = 'trial' and p_status in ('active', 'suspended', 'closed'))
    or (v_old.status = 'active' and p_status in ('suspended', 'closed'))
    or (v_old.status = 'suspended' and p_status in ('active', 'closed')))) then
    raise exception 'status_transition_not_allowed' using errcode = 'P0001';
  end if;
  if p_status <> v_old.status and p_status in ('suspended', 'closed')
     and (v_reason is null or length(v_reason) < 5) then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;
  if p_status = v_old.status and p_plan = v_old.plan then
    return v_old;  -- nothing to change: no rate-limit slot, no audit
  end if;
  if not private.rate_limit_hit('platform.tenant.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  update public.tenants set plan = p_plan, status = p_status, updated_at = clock_timestamp()
   where id = p_tenant_id
  returning * into v_new;

  perform private.log_audit_event('platform.tenant.updated', p_tenant_id, 'tenant', p_tenant_id::text, 'success',
    jsonb_build_object('plan', v_new.plan, 'status', v_new.status, 'reason', v_reason,
                       'previous', jsonb_build_object('plan', v_old.plan, 'status', v_old.status)),
    null, 'platform_admin', v_uid);
  return v_new;
end;
$$;
