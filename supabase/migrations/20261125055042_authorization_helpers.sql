-- FEAT-002: authorization helpers (docs/DATABASE.md §4, ADR-0003).
--
-- Why SECURITY DEFINER: these functions read memberships / role tables that are themselves protected
-- by RLS policies which call these functions; evaluating them as the caller would recurse. Each one
-- only ever answers questions about the *calling* user (auth.uid()), pins search_path = '' and uses
-- fully qualified names. The private schema is not exposed through the Data API; authenticated needs
-- USAGE on it only so that RLS policies can evaluate the helpers.

grant usage on schema private to authenticated, service_role;

-- Tenants where the caller has an ACTIVE membership in a trial/active tenant (FR-002-01, BR-ID-06, BR-TN-02).
create function private.active_tenant_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active');
$$;

-- Tenants where the caller holds `perm` through any active role (any branch).
create function private.tenant_ids_with_permission(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active'
    join public.role_permissions rp on rp.role_id = r.id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm;
$$;

create function private.is_active_member(tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.active_tenant_ids() id where id = tenant);
$$;

create function private.has_permission(tenant uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.tenant_ids_with_permission(perm) id where id = tenant);
$$;

-- Organization-scoped grant, or a grant scoped to exactly this branch (AC-002-11).
create function private.has_branch_permission(tenant uuid, branch uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.memberships m
      join public.tenants t on t.id = m.tenant_id
      join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
      join public.roles r on r.id = mr.role_id and r.status = 'active'
      join public.role_permissions rp on rp.role_id = r.id
     where m.user_id = auth.uid()
       and m.tenant_id = tenant
       and m.status = 'active'
       and t.status in ('trial', 'active')
       and rp.permission_code = perm
       and (r.scope = 'organization' or mr.branch_id = branch)
  );
$$;

-- The caller's effective permission codes in a tenant (role delegation is limited to this set).
create function private.delegable_permissions(tenant uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct rp.permission_code
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active'
    join public.role_permissions rp on rp.role_id = r.id
   where m.user_id = auth.uid()
     and m.tenant_id = tenant
     and m.status = 'active'
     and t.status in ('trial', 'active');
$$;

-- Platform admin = active grant AND the session is MFA-verified (aal2) (BR-ID-07, FR-002-06).
create function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.revoked_at is null);
$$;

grant execute on function
  private.active_tenant_ids(),
  private.tenant_ids_with_permission(text),
  private.is_active_member(uuid),
  private.has_permission(uuid, text),
  private.has_branch_permission(uuid, uuid, text),
  private.delegable_permissions(uuid),
  private.is_platform_admin()
to authenticated, service_role;

-- Audit writer (FR-002-07). SECURITY DEFINER because audit_events has no insert policy for any API
-- role. Not executable by authenticated users (they must not forge audit entries): trusted RPCs
-- (definer functions owned by postgres) and server code using service_role call it.
create function private.log_audit_event(
  p_action text,
  p_tenant_id uuid default null,
  p_resource_type text default null,
  p_resource_id text default null,
  p_outcome text default 'success',
  p_metadata jsonb default '{}'::jsonb,
  p_request_id text default null,
  p_actor_type text default null,
  p_actor_user_id uuid default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_actor uuid := coalesce(p_actor_user_id, auth.uid());
begin
  insert into public.audit_events (tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, outcome, request_id, metadata)
  values (
    p_tenant_id,
    v_actor,
    coalesce(p_actor_type, case when v_actor is null then 'system' else 'user' end),
    p_action, p_resource_type, p_resource_id, p_outcome, p_request_id, coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.log_audit_event(text, uuid, text, text, text, jsonb, text, text, uuid) from public, anon, authenticated;
grant execute on function private.log_audit_event(text, uuid, text, text, text, jsonb, text, text, uuid) to service_role;

-- Rate limiter (FR-002-08, ADR-0006): fixed window, atomic increment. Returns true when allowed.
create function private.rate_limit_hit(p_key text, p_max integer, p_window_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 200 then
    raise exception 'invalid rate limit key' using errcode = '22023';
  end if;
  if p_max < 1 or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid rate limit parameters' using errcode = '22023';
  end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into private.rate_limits as rl (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = rl.count + 1
  returning count into v_count;
  return v_count <= p_max;
end;
$$;
revoke all on function private.rate_limit_hit(text, integer, integer) from public, anon, authenticated;

-- Callable through the Data API by server code holding the secret key only (e.g. login throttling
-- happens before the user is authenticated).
create function public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer) returns boolean
language sql security definer set search_path = '' as $$
  select private.rate_limit_hit(p_key, p_max, p_window_seconds);
$$;
comment on function public.check_rate_limit(text, integer, integer) is
  'SECURITY DEFINER: writes private.rate_limits on behalf of trusted server code. Executable by service_role only.';
revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

-- Housekeeping: drop windows older than a day (called by a scheduled job, FEAT-007).
create function private.purge_rate_limits() returns integer
language sql security definer set search_path = '' as $$
  with d as (delete from private.rate_limits where window_start < now() - interval '1 day' returning 1)
  select count(*)::integer from d;
$$;
revoke all on function private.purge_rate_limits() from public, anon, authenticated;
