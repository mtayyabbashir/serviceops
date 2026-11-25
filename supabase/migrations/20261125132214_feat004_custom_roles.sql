-- FEAT-004 Roles & permissions: the only write path for custom roles.
-- Role tables keep NO write privileges for API roles (FEAT-002). These SECURITY DEFINER functions are
-- the reviewed exception: each derives the tenant from verified data, requires `role.manage` through the
-- MFA-aware helpers, enforces delegation (BR-RL-05), reserved names, BR-RL-02, optimistic versioning,
-- a per-business cap, a per-user rate limit, and writes an audit event in the same transaction.
-- Errors use SQLSTATE P0001 with a stable message key that the app maps to text.

-- Names are unique per business, ignoring case and surrounding spaces (D4-3).
create unique index roles_tenant_name_unique on public.roles (tenant_id, lower(btrim(name)))
  where tenant_id is not null;

-- Permission codes the caller holds through ORGANIZATION-scoped roles in a tenant. An organization-wide
-- custom role may only contain these: a permission held for one branch must not become business-wide.
create function private.org_delegable_permissions(tenant uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct rp.permission_code
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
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
revoke all on function private.org_delegable_permissions(uuid) from public, anon;
grant execute on function private.org_delegable_permissions(uuid) to authenticated, service_role;

-- Codes in p_codes the caller may NOT add to a role of the given scope (empty = all allowed).
create function private.non_delegable(tenant uuid, role_scope text, p_codes text[]) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c order by c), '{}')
    from unnest(p_codes) as c
   where c not in (
     select d from private.delegable_permissions(tenant) d where role_scope = 'branch'
     union
     select d from private.org_delegable_permissions(tenant) d where role_scope = 'organization');
$$;
revoke all on function private.non_delegable(uuid, text, text[]) from public, anon;
grant execute on function private.non_delegable(uuid, text, text[]) to authenticated, service_role;

create function public.save_custom_role(
  p_tenant_id uuid,
  p_role_id uuid,               -- null = create
  p_name text,
  p_description text,
  p_scope text,
  p_view_mode text,
  p_permissions text[],
  p_expected_version integer    -- required when updating
) returns public.roles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_codes text[];
  v_old public.roles;
  v_old_codes text[] := '{}';
  v_added text[];
  v_bad text[];
  v_role public.roles;
begin
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'role.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('role.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Input (the app validates with Zod too; the database is the authority).
  if length(v_name) not between 3 and 60 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_desc is not null and length(v_desc) > 300 then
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
  if exists (select 1 from public.roles r where r.tenant_id is null and lower(r.name) = lower(v_name)) then
    raise exception 'role_name_reserved' using errcode = 'P0001';
  end if;

  if p_role_id is not null then
    select * into v_old from public.roles where id = p_role_id for update;
    -- Unknown role, a system role, or another business's role: same answer (no probing).
    if not found or v_old.tenant_id is distinct from p_tenant_id then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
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
  else
    if (select count(*) from public.roles r where r.tenant_id = p_tenant_id and r.status = 'active') >= 50 then
      raise exception 'role_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  -- Delegation (BR-RL-05): every permission being added must be one the editor holds at this scope.
  -- Permissions the role already has may stay (keeping them grants nothing new). Widening the scope
  -- of an unassigned role re-checks all of its permissions.
  if p_role_id is not null and v_old.scope = p_scope then
    select coalesce(array_agg(c), '{}') into v_added from unnest(v_codes) c where not (c = any (v_old_codes));
  else
    v_added := v_codes;
  end if;
  v_bad := private.non_delegable(p_tenant_id, p_scope, v_added);
  if cardinality(v_bad) > 0 then
    raise exception 'permission_not_delegable' using errcode = 'P0001', detail = array_to_string(v_bad, ',');
  end if;

  if exists (select 1 from public.roles r where r.tenant_id = p_tenant_id and lower(btrim(r.name)) = lower(v_name)
              and r.id is distinct from p_role_id) then
    raise exception 'role_name_taken' using errcode = 'P0001';
  end if;

  if p_role_id is null then
    insert into public.roles (tenant_id, name, description, scope, view_mode)
    values (p_tenant_id, v_name, v_desc, p_scope, 'full')
    returning * into v_role;
  else
    -- Drop removed grants first and switch to full mode so the BR-RL-02 triggers see a consistent state.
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

  perform private.log_audit_event(
    case when p_role_id is null then 'role.created' else 'role.updated' end,
    p_tenant_id, 'role', v_role.id::text, 'success',
    jsonb_build_object(
      'name', v_role.name, 'scope', v_role.scope, 'view_mode', v_role.view_mode,
      'permissions', to_jsonb(v_codes),
      'previous', case when p_role_id is null then null else jsonb_build_object(
        'name', v_old.name, 'scope', v_old.scope, 'view_mode', v_old.view_mode, 'permissions', to_jsonb(v_old_codes)) end));
  return v_role;
end;
$$;

create function public.set_custom_role_status(p_role_id uuid, p_status text, p_expected_version integer)
returns public.roles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.roles;
  v_role public.roles;
  v_codes text[];
  v_assigned integer;
begin
  if v_uid is null or p_role_id is null or p_status is null or p_status not in ('active', 'archived') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.roles where id = p_role_id for update;
  if not found or v_old.tenant_id is null or not private.has_permission(v_old.tenant_id, 'role.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('role.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'role_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.status = p_status then
    return v_old;
  end if;

  select coalesce(array_agg(permission_code order by permission_code), '{}') into v_codes
    from public.role_permissions where role_id = v_old.id;

  if p_status = 'archived' then
    select count(*) into v_assigned from public.membership_roles where role_id = v_old.id;
    if v_assigned > 0 then
      raise exception 'role_in_use' using errcode = 'P0001', detail = v_assigned::text;
    end if;
  else
    -- Restoring makes the role assignable again: same rules as creating it.
    if (select count(*) from public.roles r where r.tenant_id = v_old.tenant_id and r.status = 'active') >= 50 then
      raise exception 'role_limit_reached' using errcode = 'P0001';
    end if;
    if cardinality(private.non_delegable(v_old.tenant_id, v_old.scope, v_codes)) > 0 then
      raise exception 'permission_not_delegable' using errcode = 'P0001';
    end if;
  end if;

  update public.roles set status = p_status, version = version + 1, updated_at = now()
   where id = v_old.id
  returning * into v_role;

  perform private.log_audit_event(
    case when p_status = 'archived' then 'role.archived' else 'role.restored' end,
    v_role.tenant_id, 'role', v_role.id::text, 'success',
    jsonb_build_object('name', v_role.name, 'permissions', to_jsonb(v_codes)));
  return v_role;
end;
$$;

-- How many assignments each role of a business has (counts only; no member identities).
create function public.role_assignment_counts(p_tenant_id uuid)
returns table (role_id uuid, assigned integer)
language sql stable security definer set search_path = '' as $$
  select mr.role_id, count(*)::integer
    from public.membership_roles mr
    join public.memberships m on m.id = mr.membership_id and m.tenant_id = mr.tenant_id
   where mr.tenant_id = p_tenant_id
     and m.status <> 'deactivated'
     and private.has_permission(p_tenant_id, 'role.view')
   group by mr.role_id;
$$;

comment on function public.save_custom_role(uuid, uuid, text, text, text, text, text[], integer) is
  'SECURITY DEFINER (FEAT-004): the only write path for custom roles; checks role.manage, delegation, BR-RL-02, versioning; audited.';
comment on function public.set_custom_role_status(uuid, text, integer) is
  'SECURITY DEFINER (FEAT-004): archive/restore a custom role; refuses archiving assigned roles; audited.';
comment on function public.role_assignment_counts(uuid) is
  'SECURITY DEFINER (FEAT-004): assignment counts per role for holders of role.view; no identities.';

revoke all on function public.save_custom_role(uuid, uuid, text, text, text, text, text[], integer) from public, anon;
revoke all on function public.set_custom_role_status(uuid, text, integer) from public, anon;
revoke all on function public.role_assignment_counts(uuid) from public, anon;
grant execute on function public.save_custom_role(uuid, uuid, text, text, text, text, text[], integer) to authenticated;
grant execute on function public.set_custom_role_status(uuid, text, integer) to authenticated;
grant execute on function public.role_assignment_counts(uuid) to authenticated;
