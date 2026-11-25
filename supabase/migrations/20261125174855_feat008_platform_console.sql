-- FEAT-008a Platform admin bootstrap & platform console (docs/features/FEAT-008).
-- Platform access always requires an active grant AND an aal2 session (private.is_platform_admin()).
-- Errors use SQLSTATE P0001 with stable message keys that the app maps to text.

-- One-time bootstrap (FR-008-01, D8-6). Service role only: called by the operator script.
create function public.bootstrap_platform_admin(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'unknown_user' using errcode = 'P0001';
  end if;
  -- Serialise concurrent bootstraps; the check and the insert happen under the same lock.
  lock table public.platform_admins in exclusive mode;
  if exists (select 1 from public.platform_admins where revoked_at is null) then
    raise exception 'platform_admin_exists' using errcode = 'P0001';
  end if;
  insert into public.platform_admins (user_id) values (p_user_id)
  on conflict (user_id) do update set revoked_at = null, granted_at = now(), granted_by = null;
  perform private.log_audit_event('platform.admin.bootstrapped', null, 'user', p_user_id::text, 'success',
                                  '{}'::jsonb, null, 'system', null);
end;
$$;
comment on function public.bootstrap_platform_admin(uuid) is
  'SECURITY DEFINER (FEAT-008): one-time first platform admin; service_role only; refuses if one exists.';
revoke all on function public.bootstrap_platform_admin(uuid) from public, anon, authenticated;
grant execute on function public.bootstrap_platform_admin(uuid) to service_role;

-- Whether the caller holds an active grant, independent of the session level, so the app can send a
-- platform admin without an authenticator to the set-up page (FR-008-03). Answers only for auth.uid().
create function public.my_platform_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.revoked_at is null);
$$;

-- Business directory (FR-008-04/05, D8-4): tenant metadata and owner contact only.
create function public.platform_tenant_directory()
returns table (
  tenant_id uuid, slug text, name text, industry text, plan text, status text,
  created_at timestamptz, updated_at timestamptz,
  branch_count integer, member_count integer, owners jsonb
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
            where m.tenant_id = t.id and m.status <> 'deactivated'), '[]'::jsonb)
    from public.tenants t
   where private.is_platform_admin()
   order by t.created_at desc, t.name;
$$;

-- Plan / status changes (FR-008-06/07, D8-2, D8-3).
create function public.platform_update_tenant(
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
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null or not private.is_platform_admin() then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('platform.tenant.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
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
  if p_status <> v_old.status and not (
       (v_old.status = 'trial' and p_status in ('active', 'suspended', 'closed'))
    or (v_old.status = 'active' and p_status in ('suspended', 'closed'))
    or (v_old.status = 'suspended' and p_status in ('active', 'closed'))) then
    raise exception 'status_transition_not_allowed' using errcode = 'P0001';
  end if;
  if v_old.status = 'closed' then
    raise exception 'status_transition_not_allowed' using errcode = 'P0001';
  end if;
  if p_status <> v_old.status and p_status in ('suspended', 'closed')
     and (v_reason is null or length(v_reason) < 5) then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;
  if p_status = v_old.status and p_plan = v_old.plan then
    return v_old;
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

comment on function public.my_platform_access() is
  'SECURITY DEFINER (FEAT-008): whether auth.uid() holds an active platform grant (routing only; data needs aal2).';
comment on function public.platform_tenant_directory() is
  'SECURITY DEFINER (FEAT-008): business directory for aal2 platform admins; tenant metadata and owner contact only.';
comment on function public.platform_update_tenant(uuid, text, text, text, timestamptz) is
  'SECURITY DEFINER (FEAT-008): plan/status changes by aal2 platform admins; transitions, reason, versioning; audited.';

revoke all on function public.my_platform_access(), public.platform_tenant_directory(),
  public.platform_update_tenant(uuid, text, text, text, timestamptz) from public, anon;
grant execute on function public.my_platform_access(), public.platform_tenant_directory(),
  public.platform_update_tenant(uuid, text, text, text, timestamptz) to authenticated;
