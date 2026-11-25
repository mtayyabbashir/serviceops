-- FEAT-002 Stage 8 hardening (independent review findings M1, M2, m1–m6; see
-- docs/features/FEAT-002/VERIFICATION.md). Forward-only: earlier FEAT-002 migrations are unchanged.

-- M1: a role's tenant can never change, and its scope cannot change while it is assigned.
--     BR-RL-02 in the database: mobile-mode roles cannot hold high-privilege permissions.
create function private.guard_role_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.tenant_id is distinct from old.tenant_id then
    raise exception 'a role cannot move between tenants' using errcode = '42501';
  end if;
  if new.scope <> old.scope and exists (select 1 from public.membership_roles mr where mr.role_id = old.id) then
    raise exception 'role scope cannot change while the role is assigned' using errcode = '23514';
  end if;
  if new.view_mode = 'mobile' and exists (
       select 1 from public.role_permissions rp join public.permissions p on p.code = rp.permission_code
        where rp.role_id = new.id and p.is_high_privilege) then
    raise exception 'mobile-mode roles cannot hold high-privilege permissions' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger roles_guard_update before update on public.roles
  for each row execute function private.guard_role_update();

create function private.guard_role_permission() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.roles r join public.permissions p on p.code = new.permission_code
              where r.id = new.role_id and r.view_mode = 'mobile' and p.is_high_privilege) then
    raise exception 'mobile-mode roles cannot hold high-privilege permissions' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger role_permissions_guard before insert or update on public.role_permissions
  for each row execute function private.guard_role_permission();

-- M1 (second line of defence) + m5: helpers only count roles of the membership's own tenant (or
-- system roles), and branch-scoped grants only on an ACTIVE branch of that tenant.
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
     and (mr.branch_id is null or b.status = 'active');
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
     and (mr.branch_id is null or b.status = 'active');
$$;

-- M2: branch-scoped visibility. A permission granted by an organization-scoped role applies to the
-- whole tenant; one granted by a branch-scoped role applies to that branch only (PERMISSIONS.md §2).
create function private.org_tenant_ids_with_permission(perm text) returns setof uuid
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
     and rp.permission_code = perm;
$$;

create function private.branch_ids_with_permission(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  -- every active branch of tenants where the permission is held organization-wide
  select b.id
    from public.branches b
   where b.status = 'active'
     and b.tenant_id in (select private.org_tenant_ids_with_permission(perm))
  union
  -- the specific active branch of each branch-scoped grant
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
     and rp.permission_code = perm;
$$;

-- Memberships the caller may see: their own; all in tenants with organization-wide user.view; and
-- those holding an assignment at a branch where the caller has user.view. (Deactivated members stay
-- visible to user.view holders on purpose: admins must be able to find and reactivate them.)
create function private.visible_membership_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.memberships m where m.user_id = auth.uid()
  union
  select m.id from public.memberships m where m.tenant_id in (select private.org_tenant_ids_with_permission('user.view'))
  union
  select mr.membership_id from public.membership_roles mr
   where mr.branch_id in (select private.branch_ids_with_permission('user.view'));
$$;

create or replace function private.visible_profile_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select auth.uid()
  union
  select m.user_id from public.memberships m where m.id in (select private.visible_membership_ids());
$$;

-- has_branch_permission now delegates to branch_ids_with_permission (active branch of the tenant only).
create or replace function private.has_branch_permission(tenant uuid, branch uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.branch_ids_with_permission(perm) id where id = branch)
     and exists (select 1 from public.branches b where b.id = branch and b.tenant_id = tenant);
$$;

grant execute on function
  private.org_tenant_ids_with_permission(text),
  private.branch_ids_with_permission(text),
  private.visible_membership_ids()
to authenticated, service_role;

drop policy memberships_select on public.memberships;
create policy memberships_select on public.memberships for select to authenticated
  using (id in (select private.visible_membership_ids()));

drop policy membership_roles_select on public.membership_roles;
create policy membership_roles_select on public.membership_roles for select to authenticated
  using (
    membership_id in (select m.id from public.memberships m where m.user_id = (select auth.uid()))
    or tenant_id in (select private.org_tenant_ids_with_permission('user.view'))
    or branch_id in (select private.branch_ids_with_permission('user.view'))
  );

-- m1: branches keep their tenant and identity; only business fields are writable.
revoke insert, update on public.branches from authenticated;
grant insert (tenant_id, name, city, address, phone, time_zone, opens_at, closes_at, status) on public.branches to authenticated;
grant update (name, city, address, phone, time_zone, opens_at, closes_at, status) on public.branches to authenticated;

-- m2: no TRUNCATE / TRIGGER / REFERENCES for API or server roles on foundation tables, and statement
-- triggers block TRUNCATE of the authorization catalogue even for the owner.
revoke truncate, trigger, references on
  public.tenants, public.branches, public.profiles, public.platform_admins, public.memberships,
  public.permissions, public.roles, public.role_permissions, public.membership_roles, public.audit_events
from service_role, authenticated, anon;

create function private.block_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% cannot be truncated', tg_table_name using errcode = '42501';
end;
$$;
create trigger permissions_no_truncate before truncate on public.permissions for each statement execute function private.block_truncate();
create trigger roles_no_truncate before truncate on public.roles for each statement execute function private.block_truncate();
create trigger role_permissions_no_truncate before truncate on public.role_permissions for each statement execute function private.block_truncate();
create trigger membership_roles_no_truncate before truncate on public.membership_roles for each statement execute function private.block_truncate();
create trigger memberships_no_truncate before truncate on public.memberships for each statement execute function private.block_truncate();

-- m3: audit rows are timestamped by the database (no backdating to dodge retention), and server code
-- writes only through private.log_audit_event.
revoke insert, update, delete on public.audit_events from service_role;
create function private.force_audit_time() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.occurred_at := now();
  return new;
end;
$$;
create trigger audit_events_force_time before insert on public.audit_events
  for each row execute function private.force_audit_time();

-- m4: indexes for policy and composite-FK columns.
create index membership_roles_tenant_membership_idx on public.membership_roles (tenant_id, membership_id);
create index membership_roles_tenant_branch_idx on public.membership_roles (tenant_id, branch_id);

-- m6: housekeeping functions callable by trusted server jobs.
grant execute on function private.rate_limit_hit(text, integer, integer), private.purge_rate_limits() to service_role;

-- M2 follow-up: tenant-level, high-privilege messaging is not in the approved matrix for Branch
-- Managers (D-06); remove it until a product decision says otherwise. System roles are protected, so
-- the protection trigger is disabled for this statement only (owner-only operation, documented).
alter table public.role_permissions disable trigger role_permissions_protect_system;
delete from public.role_permissions
 where role_id = (select id from public.roles where tenant_id is null and key = 'branch_manager')
   and permission_code = 'messaging.manage';
alter table public.role_permissions enable trigger role_permissions_protect_system;
