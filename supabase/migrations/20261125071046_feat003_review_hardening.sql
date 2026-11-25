-- FEAT-003 Stage 8 hardening (independent review B1–B3, M2, m3, m4; docs/features/FEAT-003/VERIFICATION.md).
-- Core rule: two-step verification is enforced by the DATABASE, not only by pages.
--  * A person who has a verified authenticator gets no tenant data until their session is aal2
--    (restrictive RLS policies + checks inside SECURITY DEFINER RPCs).
--  * "MFA is mandatory for high-privilege roles" (D-07) is a database setting (default ON). While it is
--    on, high-privilege permissions only count in aal2 sessions.

-- Settings ---------------------------------------------------------------------------------------
create table private.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
comment on table private.app_settings is 'Security-relevant platform settings. Changed only by migrations or platform operators.';
insert into private.app_settings (key, value) values ('admin_mfa_required', 'true'::jsonb);

create function private.admin_mfa_required() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value)::boolean from private.app_settings where key = 'admin_mfa_required'), true);
$$;

-- B1/B3: assurance computed only from the verified JWT and auth.mfa_factors -----------------------
create function private.session_aal() returns text
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '');
$$;

create function private.has_verified_factor() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;

-- True unless the person has an authenticator and this session has not passed the second step.
create function private.mfa_satisfied() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_aal() = 'aal2' or not private.has_verified_factor();
$$;

-- D-07: a permission is usable unless it is high-privilege, admin MFA is required, and the session
-- is not aal2.
create function private.permission_usable(perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_aal() = 'aal2'
      or not private.admin_mfa_required()
      or not exists (select 1 from public.permissions p where p.code = perm and p.is_high_privilege);
$$;

grant execute on function private.admin_mfa_required(), private.session_aal(), private.has_verified_factor(),
  private.mfa_satisfied(), private.permission_usable(text) to authenticated, service_role;

-- Helpers: add MFA satisfaction and high-privilege usability (bodies otherwise as in FEAT-002) ------
create or replace function private.active_tenant_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and private.mfa_satisfied();
$$;

create or replace function private.tenant_ids_with_permission(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
    left join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and (mr.branch_id is null or b.status = 'active')
     and private.mfa_satisfied()
     and private.permission_usable(perm);
$$;

create or replace function private.org_tenant_ids_with_permission(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct m.tenant_id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'organization'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and private.mfa_satisfied()
     and private.permission_usable(perm);
$$;

create or replace function private.branch_ids_with_permission(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id
    from public.branches b
   where b.status = 'active'
     and b.tenant_id in (select private.org_tenant_ids_with_permission(perm))
  union
  select b.id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'branch'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
    join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id and b.status = 'active'
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and rp.permission_code = perm
     and private.mfa_satisfied()
     and private.permission_usable(perm);
$$;

create or replace function private.delegable_permissions(tenant uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct rp.permission_code
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active' and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
    left join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id
   where m.user_id = auth.uid()
     and m.tenant_id = tenant
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and (mr.branch_id is null or b.status = 'active')
     and private.mfa_satisfied()
     and private.permission_usable(rp.permission_code);
$$;

-- B3: restrictive policies, so no permissive policy (present or future) can leak data to an
-- MFA-enrolled person whose session has not passed the second step.
do $$
declare
  t text;
begin
  foreach t in array array['tenants', 'branches', 'profiles', 'platform_admins', 'memberships', 'roles',
                           'role_permissions', 'membership_roles', 'audit_events'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()))',
      t || '_mfa_satisfied', t);
  end loop;
end;
$$;

-- RPCs bypass RLS, so they check MFA explicitly ----------------------------------------------------
create or replace function public.my_workspaces()
returns table (tenant_id uuid, slug text, name text, industry text, plan text, tenant_status text, membership_status text, can_access boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.slug::text, t.name, t.industry, t.plan, t.status, m.status,
         (m.status = 'active' and t.status in ('trial', 'active')) as can_access
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
   where m.user_id = auth.uid()
     and private.mfa_satisfied()
   order by t.name;
$$;

-- What the app needs to decide the sign-in gate (B1): the verified session level, whether an
-- authenticator exists, and whether this tenant role requires one (D-07). Answers only for auth.uid().
create function public.my_assurance(p_tenant_id uuid default null)
returns table (aal text, has_verified_factor boolean, mfa_setup_required boolean)
language sql stable security definer set search_path = '' as $$
  select private.session_aal(),
         private.has_verified_factor(),
         (p_tenant_id is not null
          and private.admin_mfa_required()
          and not private.has_verified_factor()
          and exists (
            select 1
              from public.memberships m
              join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
              join public.role_permissions rp on rp.role_id = mr.role_id
              join public.permissions p on p.code = rp.permission_code and p.is_high_privilege
             where m.user_id = auth.uid() and m.tenant_id = p_tenant_id and m.status = 'active'));
$$;
revoke all on function public.my_assurance(uuid) from public, anon;
grant execute on function public.my_assurance(uuid) to authenticated, service_role;

-- M2: reset a counter after a successful attempt (failures are counted atomically BEFORE trying).
create function public.rate_limit_reset(p_key text) returns void
language sql security definer set search_path = '' as $$
  delete from private.rate_limits where key = p_key;
$$;
comment on function public.rate_limit_reset(text) is 'SECURITY DEFINER: trusted server code only (service_role).';
revoke all on function public.rate_limit_reset(text) from public, anon, authenticated;
grant execute on function public.rate_limit_reset(text) to service_role;

-- m3: auth audit events record the client IP.
drop function public.record_audit_event(text, text, uuid, uuid, jsonb, text);
create function public.record_audit_event(
  p_action text,
  p_outcome text default 'success',
  p_actor_user_id uuid default null,
  p_tenant_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_request_id text default null,
  p_ip inet default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if p_action !~ '^auth\.[a-z_]+(\.[a-z_]+)*$' then
    raise exception 'only auth.* events may be recorded through this function' using errcode = '22023';
  end if;
  insert into public.audit_events (tenant_id, actor_user_id, actor_type, action, resource_type, outcome, request_id, ip, metadata)
  values (p_tenant_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
          p_action, 'auth', p_outcome, p_request_id, p_ip, coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.record_audit_event(text, text, uuid, uuid, jsonb, text, inet) from public, anon, authenticated;
grant execute on function public.record_audit_event(text, text, uuid, uuid, jsonb, text, inet) to service_role;
