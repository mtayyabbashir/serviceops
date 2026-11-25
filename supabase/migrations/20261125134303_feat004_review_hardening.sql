-- FEAT-004 Stage 8 hardening (independent review M1, M2, m1, m3, m4, m6, m7 and nits;
-- docs/features/FEAT-004/VERIFICATION.md). Forward-only: the FEAT-004 migration is unchanged.
--
-- Rules after this migration (decisions D4-9, D4-10, D4-11):
--  * Only people who hold `role.manage` through an ORGANIZATION-scoped role manage custom roles (M1).
--  * Every permission a manager puts in a role must be one they hold organization-wide (M1).
--  * To edit, archive or restore a role, the manager must hold every permission it already contains,
--    so nobody can strip, rename or hide a role more powerful than themselves (M2).
--  * Role names are normalised: whitespace collapsed (including Unicode spaces); control and invisible
--    formatting characters are refused (m1).
--  * Custom roles and their grants are readable only by people who can see roles, assign them or view
--    the team, plus each person's own roles (m4).

-- Helpers ------------------------------------------------------------------------------------------
create function private.can_manage_roles(tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.org_tenant_ids_with_permission('role.manage') id where id = tenant);
$$;

-- Org-scoped grants only, and only assignments without a branch (defence in depth, review m5).
create or replace function private.org_delegable_permissions(tenant uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct rp.permission_code
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.branch_id is null
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'organization'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.role_permissions rp on rp.role_id = r.id
   where m.user_id = auth.uid()
     and m.tenant_id = tenant
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and private.mfa_satisfied()
     and private.permission_usable(rp.permission_code);
$$;

-- Codes the caller does not hold organization-wide (scope no longer matters: M1).
drop function private.non_delegable(uuid, text, text[]);
create function private.non_delegable(tenant uuid, p_codes text[]) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(c order by c), '{}')
    from unnest(p_codes) as c
   where c not in (select d from private.org_delegable_permissions(tenant) d);
$$;

-- Normalised role name, or null when it contains control/invisible formatting characters (m1).
create function private.normalize_role_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_name is null then null
    when p_name ~ '[[:cntrl:]­؜᠎​-‏‪-‮⁠-⁯﻿]' then null
    else btrim(regexp_replace(p_name, '[[:space:]   -     　]+', ' ', 'g'))
  end;
$$;

revoke all on function private.org_delegable_permissions(uuid), private.non_delegable(uuid, text[]),
  private.can_manage_roles(uuid), private.normalize_role_name(text) from public, anon, authenticated;

-- m4: restricted visibility of custom roles ---------------------------------------------------------
create function private.my_role_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select mr.role_id
    from public.memberships m
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
   where m.user_id = auth.uid() and m.status = 'active' and private.mfa_satisfied();
$$;
revoke all on function private.my_role_ids() from public, anon;
grant execute on function private.my_role_ids() to authenticated;

drop policy roles_select on public.roles;
create policy roles_select on public.roles for select to authenticated
  using (
    (tenant_id is null and (select auth.uid()) is not null)
    or id in (select private.my_role_ids())
    or tenant_id in (select private.tenant_ids_with_permission('role.view'))
    or tenant_id in (select private.tenant_ids_with_permission('role.manage'))
    or tenant_id in (select private.tenant_ids_with_permission('role.assign'))
    or tenant_id in (select private.tenant_ids_with_permission('user.view'))
  );

-- RPCs -----------------------------------------------------------------------------------------------
create or replace function public.save_custom_role(
  p_tenant_id uuid,
  p_role_id uuid,
  p_name text,
  p_description text,
  p_scope text,
  p_view_mode text,
  p_permissions text[],
  p_expected_version integer
) returns public.roles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.normalize_role_name(coalesce(p_name, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_codes text[];
  v_old public.roles;
  v_old_codes text[] := '{}';
  v_bad text[];
  v_role public.roles;
begin
  if v_uid is null or p_tenant_id is null or not private.can_manage_roles(p_tenant_id) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('role.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) not between 3 and 60 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_desc is not null and (length(v_desc) > 300 or v_desc ~ '[[:cntrl:]]') then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;
  if p_scope is null or p_scope not in ('organization', 'branch')
     or p_view_mode is null or p_view_mode not in ('full', 'mobile') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct c order by c), '{}') into v_codes
    from unnest(coalesce(p_permissions, '{}')) as c;
  if cardinality(v_codes) = 0 then
    raise exception 'permissions_required' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_codes) c where c is null or c not in (select code from public.permissions)) then
    raise exception 'unknown_permission' using errcode = 'P0001';
  end if;
  if p_view_mode = 'mobile' and exists (
       select 1 from public.permissions p where p.code = any (v_codes) and p.is_high_privilege) then
    raise exception 'mobile_high_privilege' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.roles r where r.tenant_id is null
              and lower(private.normalize_role_name(r.name)) = lower(v_name)) then
    raise exception 'role_name_reserved' using errcode = 'P0001';
  end if;

  -- m6: serialise creates/restores per business so the cap holds under concurrency.
  perform 1 from public.tenants where id = p_tenant_id for update;

  if p_role_id is not null then
    -- m7: unlocked read and tenant check before taking a row lock.
    if not exists (select 1 from public.roles where id = p_role_id and tenant_id = p_tenant_id) then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
    select * into v_old from public.roles where id = p_role_id for update;
    if v_old.status <> 'active' then
      raise exception 'role_archived' using errcode = 'P0001';
    end if;
    if p_expected_version is null or v_old.version <> p_expected_version then
      raise exception 'role_version_conflict' using errcode = 'P0001';
    end if;
    if v_old.scope <> p_scope and exists (select 1 from public.membership_roles mr where mr.role_id = v_old.id) then
      raise exception 'role_scope_locked' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(permission_code order by permission_code), '{}') into v_old_codes
      from public.role_permissions where role_id = v_old.id;
    -- M2: you may only manage roles that are a subset of your own organization-wide rights.
    if cardinality(private.non_delegable(p_tenant_id, v_old_codes)) > 0 then
      raise exception 'role_exceeds_your_access' using errcode = 'P0001';
    end if;
  else
    if (select count(*) from public.roles r where r.tenant_id = p_tenant_id and r.status = 'active') >= 50 then
      raise exception 'role_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  -- M1: every permission in the saved role must be held organization-wide by the editor.
  v_bad := private.non_delegable(p_tenant_id, v_codes);
  if cardinality(v_bad) > 0 then
    raise exception 'permission_not_delegable' using errcode = 'P0001', detail = array_to_string(v_bad, ',');
  end if;

  if exists (select 1 from public.roles r where r.tenant_id = p_tenant_id
              and lower(private.normalize_role_name(r.name)) = lower(v_name) and r.id is distinct from p_role_id) then
    raise exception 'role_name_taken' using errcode = 'P0001';
  end if;

  begin
    if p_role_id is null then
      insert into public.roles (tenant_id, name, description, scope, view_mode)
      values (p_tenant_id, v_name, v_desc, p_scope, 'full')
      returning * into v_role;
    else
      delete from public.role_permissions where role_id = v_old.id and not (permission_code = any (v_codes));
      update public.roles set view_mode = 'full' where id = v_old.id;
      v_role := v_old;
    end if;

    insert into public.role_permissions (role_id, permission_code)
    select v_role.id, c from unnest(v_codes) c
    on conflict do nothing;

    update public.roles
       set name = v_name, description = v_desc, scope = p_scope, view_mode = p_view_mode,
           version = case when p_role_id is null then 1 else v_old.version + 1 end,
           updated_at = now()
     where id = v_role.id
    returning * into v_role;
  exception when unique_violation then
    raise exception 'role_name_taken' using errcode = 'P0001';  -- m6: concurrent duplicate name
  end;

  perform private.log_audit_event(
    case when p_role_id is null then 'role.created' else 'role.updated' end,
    p_tenant_id, 'role', v_role.id::text, 'success',
    jsonb_build_object(
      'name', v_role.name, 'description', v_role.description, 'scope', v_role.scope,
      'view_mode', v_role.view_mode, 'version', v_role.version, 'permissions', to_jsonb(v_codes),
      'previous', case when p_role_id is null then null else jsonb_build_object(
        'name', v_old.name, 'description', v_old.description, 'scope', v_old.scope,
        'view_mode', v_old.view_mode, 'version', v_old.version, 'permissions', to_jsonb(v_old_codes)) end));
  return v_role;
end;
$$;

create or replace function public.set_custom_role_status(p_role_id uuid, p_status text, p_expected_version integer)
returns public.roles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_old public.roles;
  v_role public.roles;
  v_codes text[];
  v_assigned integer;
begin
  if v_uid is null or p_role_id is null or p_status is null or p_status not in ('active', 'archived') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- m7: unlocked read and permission check before any lock.
  select tenant_id into v_tenant from public.roles where id = p_role_id;
  if v_tenant is null or not private.can_manage_roles(v_tenant) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('role.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  perform 1 from public.tenants where id = v_tenant for update;  -- m6
  select * into v_old from public.roles where id = p_role_id for update;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'role_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.status = p_status then
    return v_old;
  end if;

  select coalesce(array_agg(permission_code order by permission_code), '{}') into v_codes
    from public.role_permissions where role_id = v_old.id;
  if cardinality(private.non_delegable(v_tenant, v_codes)) > 0 then
    raise exception 'role_exceeds_your_access' using errcode = 'P0001';  -- M2
  end if;

  if p_status = 'archived' then
    select count(*) into v_assigned from public.membership_roles where role_id = v_old.id;
    if v_assigned > 0 then
      raise exception 'role_in_use' using errcode = 'P0001', detail = v_assigned::text;
    end if;
  elsif (select count(*) from public.roles r where r.tenant_id = v_tenant and r.status = 'active') >= 50 then
    raise exception 'role_limit_reached' using errcode = 'P0001';
  end if;

  update public.roles set status = p_status, version = version + 1, updated_at = now()
   where id = v_old.id
  returning * into v_role;

  perform private.log_audit_event(
    case when p_status = 'archived' then 'role.archived' else 'role.restored' end,
    v_tenant, 'role', v_role.id::text, 'success',
    jsonb_build_object('name', v_role.name, 'permissions', to_jsonb(v_codes),
                       'version', v_role.version, 'previous_version', v_old.version));
  return v_role;
end;
$$;

-- m3: one definition of "assigned" (every assignment row, as the archive guard and scope lock use);
-- available to people who can view or manage roles.
create or replace function public.role_assignment_counts(p_tenant_id uuid)
returns table (role_id uuid, assigned integer)
language sql stable security definer set search_path = '' as $$
  select mr.role_id, count(*)::integer
    from public.membership_roles mr
   where mr.tenant_id = p_tenant_id
     and (private.has_permission(p_tenant_id, 'role.view') or private.can_manage_roles(p_tenant_id))
   group by mr.role_id;
$$;

-- m8: what the role editor may offer (organization-wide grants of a role manager).
create function public.my_grantable_permissions(p_tenant_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select code from private.org_delegable_permissions(p_tenant_id) code
   where private.can_manage_roles(p_tenant_id)
   order by 1;
$$;
comment on function public.my_grantable_permissions(uuid) is
  'SECURITY DEFINER (FEAT-004): the caller''s own organization-wide permission codes when they manage roles.';
revoke all on function public.my_grantable_permissions(uuid) from public, anon;
grant execute on function public.my_grantable_permissions(uuid) to authenticated;

-- m2 (refusals leave a trace): server code may record access.* denials, in addition to auth.* events.
create or replace function public.record_audit_event(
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
  if p_action !~ '^auth\.[a-z_]+(\.[a-z_]+)*$'
     and not (p_action ~ '^access\.[a-z_]+(\.[a-z_]+)*$' and p_outcome = 'denied') then
    raise exception 'only auth.* events and access.* denials may be recorded through this function' using errcode = '22023';
  end if;
  insert into public.audit_events (tenant_id, actor_user_id, actor_type, action, resource_type, outcome, request_id, ip, metadata)
  values (p_tenant_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
          p_action, split_part(p_action, '.', 1), p_outcome, p_request_id, p_ip, coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
