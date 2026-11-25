-- FEAT-003: RPCs for sign-in and workspace resolution (docs/features/FEAT-003/TSD.md).
-- SECURITY DEFINER rationale: each function answers only about the calling user (auth.uid()) and
-- needs to read RLS-protected membership data that the caller could not otherwise see in full
-- (e.g. the name of a tenant where their own membership is suspended, to explain the state).

-- The caller's own memberships with a tenant summary (FR-003-05/07).
create function public.my_workspaces()
returns table (
  tenant_id uuid,
  slug text,
  name text,
  industry text,
  plan text,
  tenant_status text,
  membership_status text,
  can_access boolean
)
language sql stable security definer set search_path = '' as $$
  select t.id, t.slug::text, t.name, t.industry, t.plan, t.status, m.status,
         (m.status = 'active' and t.status in ('trial', 'active')) as can_access
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
   where m.user_id = auth.uid()
   order by t.name;
$$;

-- The caller's effective permission codes in a tenant (FR-003-06). Empty when not an active member.
create function public.my_permissions(p_tenant_id uuid)
returns setof text
language sql stable security definer set search_path = '' as $$
  select code from private.delegable_permissions(p_tenant_id) as code order by 1;
$$;

revoke all on function public.my_workspaces(), public.my_permissions(uuid) from public, anon;
grant execute on function public.my_workspaces(), public.my_permissions(uuid) to authenticated, service_role;

-- Server-side audit recording (FR-003-11). service_role only; the action namespace is restricted so
-- server code can record authentication events without being able to impersonate other modules.
create function public.record_audit_event(
  p_action text,
  p_outcome text default 'success',
  p_actor_user_id uuid default null,
  p_tenant_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_request_id text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if p_action !~ '^auth\.[a-z_]+(\.[a-z_]+)*$' then
    raise exception 'only auth.* events may be recorded through this function' using errcode = '22023';
  end if;
  return private.log_audit_event(
    p_action, p_tenant_id, 'auth', null, p_outcome, coalesce(p_metadata, '{}'::jsonb), p_request_id,
    case when p_actor_user_id is null then 'system' else 'user' end, p_actor_user_id
  );
end;
$$;
revoke all on function public.record_audit_event(text, text, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_audit_event(text, text, uuid, uuid, jsonb, text) to service_role;

-- Read-only view of a rate-limit window, so sign-in can count only FAILED attempts per email
-- (increment after a failure; check the count before trying). service_role only.
create function public.rate_limit_count(p_key text, p_window_seconds integer) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select rl.count from private.rate_limits rl
     where rl.key = p_key
       and rl.window_start = to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)
  ), 0);
$$;
comment on function public.rate_limit_count(text, integer) is
  'SECURITY DEFINER: reads private.rate_limits for trusted server code. Executable by service_role only.';
revoke all on function public.rate_limit_count(text, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_count(text, integer) to service_role;
