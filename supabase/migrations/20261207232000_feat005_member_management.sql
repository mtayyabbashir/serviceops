-- FEAT-005 user management: role changes, last-admin protection (BR-ID-05), member directory.
-- Forward-only. Delegation follows the invitation rules (FEAT-006) with role.assign in place of
-- user.invite, so nobody can grant or remove a role they could not have granted.

-- Why a role assignment by p_user would be refused, or null when allowed.
create function private.role_assignment_refusal(p_user uuid, p_tenant uuid, p_role_id uuid, p_branch_id uuid)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.roles;
begin
  if p_user is null then return 'forbidden'; end if;
  select * into v_role from public.roles
   where id = p_role_id and status = 'active' and (tenant_id is null or tenant_id = p_tenant);
  if not found then return 'invalid_role'; end if;
  if v_role.scope = 'organization' then
    if p_branch_id is not null then return 'invalid_branch'; end if;
    if not private.user_holds_at(p_user, p_tenant, null, 'role.assign')
       or exists (select 1 from public.role_permissions rp where rp.role_id = v_role.id
                   and not private.user_holds_at(p_user, p_tenant, null, rp.permission_code)) then
      return 'role_not_delegable';
    end if;
  else
    if p_branch_id is null or not exists (select 1 from public.branches b
         where b.id = p_branch_id and b.tenant_id = p_tenant and b.status = 'active') then
      return 'invalid_branch';
    end if;
    if not private.user_holds_at(p_user, p_tenant, p_branch_id, 'role.assign') then return 'branch_not_covered'; end if;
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
revoke all on function private.role_assignment_refusal(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- Active members of the tenant holding business_admin, optionally ignoring one membership.
create function private.active_admin_count(p_tenant uuid, p_except uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(distinct m.id)::integer
    from public.memberships m
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.branch_id is null
    join public.roles r on r.id = mr.role_id and r.tenant_id is null and r.key = 'business_admin' and r.status = 'active'
   where m.tenant_id = p_tenant and m.status = 'active' and m.id is distinct from p_except;
$$;
revoke all on function private.active_admin_count(uuid, uuid) from public, anon, authenticated;

-- Role choices the caller may assign (same rule as change_member_roles).
create function public.assignable_roles(p_tenant_id uuid)
returns table (role_id uuid, role_name text, scope text, branch_id uuid, branch_name text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.scope, b.id, b.name
    from public.roles r
    left join public.branches b on r.scope = 'branch' and b.tenant_id = p_tenant_id and b.status = 'active'
   where r.status = 'active'
     and (r.tenant_id is null or r.tenant_id = p_tenant_id)
     and (r.scope = 'organization' or b.id is not null)
     and private.role_assignment_refusal(auth.uid(), p_tenant_id, r.id, b.id) is null
   order by r.tenant_id nulls first, r.name, b.name;
$$;
revoke all on function public.assignable_roles(uuid) from public, anon;
grant execute on function public.assignable_roles(uuid) to authenticated;

-- Replace a member's roles. p_assignments: [{"role_id": uuid, "branch_id": uuid|null}, ...] (1..10).
-- Returns 'updated', 'conflict', or a refusal key: forbidden, invalid_input, self, last_admin,
-- invalid_role, invalid_branch, branch_not_covered, role_not_delegable, rate_limited.
create function public.change_member_roles(
  p_tenant_id uuid, p_membership_id uuid, p_expected_version integer, p_assignments jsonb
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  m public.memberships%rowtype;
  v_new jsonb := '[]'::jsonb;
  v_item jsonb;
  v_role uuid;
  v_branch uuid;
  v_refusal text;
  v_before jsonb;
  v_old record;
begin
  if v_uid is null or private.session_aal() is distinct from 'aal2' then return 'forbidden'; end if;
  if p_tenant_id is null or p_membership_id is null or p_expected_version is null
     or jsonb_typeof(p_assignments) is distinct from 'array'
     or jsonb_array_length(p_assignments) not between 1 and 10 then
    return 'invalid_input';
  end if;
  if not exists (select 1 from public.memberships cm where cm.tenant_id = p_tenant_id and cm.user_id = v_uid and cm.status = 'active')
     or not private.has_permission(p_tenant_id, 'role.assign') then
    return 'forbidden';
  end if;
  if not private.rate_limit_hit('member.roles:' || v_uid::text, 60, 3600) then return 'rate_limited'; end if;

  -- Serialize with status changes, role edits and archive (KI-04) in this business.
  perform 1 from public.tenants where id = p_tenant_id for update;
  select * into m from public.memberships where id = p_membership_id and tenant_id = p_tenant_id for update;
  if not found then return 'forbidden'; end if;
  if m.user_id = v_uid then return 'self'; end if;
  if m.version is distinct from p_expected_version then return 'conflict'; end if;

  -- Validate and de-duplicate the new set; lock each role so it cannot be archived or rescoped meanwhile.
  for v_item in select * from jsonb_array_elements(p_assignments) loop
    begin
      v_role := (v_item ->> 'role_id')::uuid;
      v_branch := nullif(v_item ->> 'branch_id', '')::uuid;
    exception when others then
      return 'invalid_input';
    end;
    if v_role is null then return 'invalid_input'; end if;
    perform 1 from public.roles where id = v_role for share;
    v_refusal := private.role_assignment_refusal(v_uid, p_tenant_id, v_role, v_branch);
    if v_refusal is not null then
      perform private.log_audit_event('access.member_roles.change_denied', p_tenant_id, 'membership', m.id::text, 'denied',
        jsonb_build_object('reason', v_refusal, 'role_id', v_role, 'branch_id', v_branch));
      return v_refusal;
    end if;
    if not v_new @> jsonb_build_array(jsonb_build_object('role_id', v_role, 'branch_id', v_branch)) then
      v_new := v_new || jsonb_build_array(jsonb_build_object('role_id', v_role, 'branch_id', v_branch));
    end if;
  end loop;

  -- Removing a role needs the same authority as granting it (no stripping an admin from below).
  for v_old in select mr.role_id, mr.branch_id from public.membership_roles mr
                where mr.membership_id = m.id and mr.tenant_id = m.tenant_id loop
    if not v_new @> jsonb_build_array(jsonb_build_object('role_id', v_old.role_id, 'branch_id', v_old.branch_id)) then
      v_refusal := private.role_assignment_refusal(v_uid, p_tenant_id, v_old.role_id, v_old.branch_id);
      if v_refusal is not null then
        perform private.log_audit_event('access.member_roles.change_denied', p_tenant_id, 'membership', m.id::text, 'denied',
          jsonb_build_object('reason', v_refusal, 'removing_role_id', v_old.role_id, 'branch_id', v_old.branch_id));
        return 'role_not_delegable';
      end if;
    end if;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('role_id', mr.role_id, 'branch_id', mr.branch_id) order by mr.role_id, mr.branch_id), '[]'::jsonb)
    into v_before from public.membership_roles mr where mr.membership_id = m.id and mr.tenant_id = m.tenant_id;

  delete from public.membership_roles where membership_id = m.id and tenant_id = m.tenant_id;
  insert into public.membership_roles (tenant_id, membership_id, role_id, branch_id)
  select p_tenant_id, m.id, (x ->> 'role_id')::uuid, nullif(x ->> 'branch_id', '')::uuid
    from jsonb_array_elements(v_new) x;

  -- BR-ID-05: the business keeps at least one active Business Admin.
  if private.active_admin_count(p_tenant_id, null) = 0 then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;

  update public.memberships set version = version + 1, updated_at = now() where id = m.id and tenant_id = m.tenant_id;
  perform private.log_audit_event('access.member_roles.changed', p_tenant_id, 'membership', m.id::text, 'success',
    jsonb_build_object('before', v_before, 'after', v_new));
  return 'updated';
exception when sqlstate 'P0001' then
  if sqlerrm = 'last_admin' then return 'last_admin'; end if;
  raise;
end;
$$;
revoke all on function public.change_member_roles(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.change_member_roles(uuid, uuid, integer, jsonb) to authenticated;

-- Status changes: Business Admins may now be managed by other Business Admins, with the
-- last-admin guard, instead of being blanket-protected. Everything else is unchanged.
create or replace function public.change_member_status(
  p_tenant_id uuid, p_membership_id uuid, p_expected_version integer,
  p_status text, p_reason text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  m public.memberships%rowtype;
  perm text;
  v_target_admin boolean;
begin
  if auth.uid() is null or private.session_aal() is distinct from 'aal2' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active','suspended','deactivated')
     or p_reason is null or length(btrim(p_reason)) not between 3 and 250 then
    raise exception 'Invalid input' using errcode = '22023';
  end if;
  perm := case when p_status = 'suspended' then 'user.suspend' else 'user.manage' end;
  if not private.holds_org_permission(p_tenant_id, perm) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  -- Serialize lifecycle changes within the business and recheck permission after locking.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if not private.holds_org_permission(p_tenant_id, perm) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into m from public.memberships
    where id = p_membership_id and tenant_id = p_tenant_id for update;
  if not found or m.user_id = auth.uid() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  v_target_admin := exists (select 1 from public.membership_roles mr join public.roles r on r.id = mr.role_id
      where mr.membership_id = m.id and mr.tenant_id = m.tenant_id and r.tenant_id is null and r.key = 'business_admin');
  -- Only a Business Admin manages another Business Admin.
  if v_target_admin and not private.user_is_business_admin(auth.uid(), p_tenant_id) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  -- Never manage a member with privileges beyond the caller's organization-wide grant.
  if exists (select 1 from public.membership_roles mr join public.role_permissions rp on rp.role_id = mr.role_id
      where mr.membership_id = m.id and mr.tenant_id = m.tenant_id
        and rp.permission_code not in (select private.org_delegable_permissions(p_tenant_id))) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_expected_version is distinct from m.version then return 'conflict'; end if;
  if not ((m.status = 'active' and p_status in ('suspended','deactivated'))
       or (m.status = 'suspended' and p_status in ('active','deactivated'))
       or (m.status = 'deactivated' and p_status = 'active')) then return 'invalid_transition'; end if;
  -- BR-ID-05: never leave the business without an active Business Admin.
  if v_target_admin and m.status = 'active' and p_status <> 'active'
     and private.active_admin_count(p_tenant_id, m.id) = 0 then
    return 'last_admin';
  end if;
  update public.memberships set status = p_status, status_reason = btrim(p_reason),
    suspended_at = case when p_status = 'suspended' then now() else null end,
    deactivated_at = case when p_status = 'deactivated' then now() else null end,
    version = version + 1, updated_at = now()
    where id = m.id and tenant_id = m.tenant_id;
  perform private.log_audit_event('access.membership_status.changed', m.tenant_id,
    'membership', m.id::text, 'success', jsonb_build_object('before',m.status,'after',p_status));
  return 'updated';
end;
$$;
revoke all on function public.change_member_status(uuid,uuid,integer,text,text) from public, anon, authenticated;
grant execute on function public.change_member_status(uuid,uuid,integer,text,text) to authenticated;

-- Member directory: the members the caller may see (same rule as the memberships RLS policy), with
-- email and last sign-in from Supabase Auth. Definer only to read auth.users; rows are limited to
-- visible memberships of this tenant, and only for callers holding user.view there.
create function public.member_directory(p_tenant_id uuid)
returns table (membership_id uuid, user_id uuid, first_name text, last_name text, email text,
  status text, version integer, activated_at timestamptz, last_sign_in_at timestamptz, roles jsonb)
language sql stable security definer set search_path = '' as $$
  select m.id, m.user_id, p.first_name, p.last_name, u.email::text, m.status, m.version, m.activated_at,
    u.last_sign_in_at,
    coalesce((select jsonb_agg(jsonb_build_object('role_id', r.id, 'name', r.name, 'key', r.key,
                 'system', r.tenant_id is null, 'branch_id', b.id, 'branch', b.name) order by r.name, b.name)
                from public.membership_roles mr
                join public.roles r on r.id = mr.role_id
                left join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id
               where mr.membership_id = m.id and mr.tenant_id = m.tenant_id), '[]'::jsonb)
    from public.memberships m
    left join public.profiles p on p.id = m.user_id
    left join auth.users u on u.id = m.user_id
   where m.tenant_id = p_tenant_id
     and (select private.mfa_satisfied())
     and private.has_permission(p_tenant_id, 'user.view')
     and m.id in (select private.visible_membership_ids());
$$;
revoke all on function public.member_directory(uuid) from public, anon;
grant execute on function public.member_directory(uuid) to authenticated;

-- Branch managers hold appointment.view (every appointment at their branch) but not the narrower
-- appointment.view_own that service providers hold, so the no-escalation rule stopped them from
-- inviting or assigning service providers at their own branch. view_own only ever widens access
-- (every check is an OR with appointment.view), so granting it changes nothing a manager can see.
-- Documented owner-only path for changing system role permissions (FEAT-002 §roles).
alter table public.role_permissions disable trigger role_permissions_protect_system;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'appointment.view_own' from public.roles r
 where r.tenant_id is null and r.key = 'branch_manager'
on conflict do nothing;
alter table public.role_permissions enable trigger role_permissions_protect_system;
