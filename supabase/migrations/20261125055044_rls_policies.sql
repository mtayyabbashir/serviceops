-- FEAT-002: row level security policies (docs/DATABASE.md §5, FSD FR-002-01..10).
--
-- Pattern: `tenant_id in (select private.tenant_ids_with_permission('code'))` so the permitted tenant
-- set is computed once per statement (Supabase RLS performance guidance), not once per row.
-- Defense in depth: table privileges are also narrowed, so a missing policy is never the only barrier.
-- Sensitive tables (memberships, membership_roles, roles, role_permissions, platform_admins,
-- audit_events, tenants) have NO write privileges for API roles; they change only through RPCs.

-- Privileges -------------------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger on
  public.tenants, public.platform_admins, public.memberships, public.permissions,
  public.roles, public.role_permissions, public.membership_roles, public.audit_events
from authenticated;
revoke delete, truncate, references, trigger on public.branches from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.profiles from authenticated;
grant update (first_name, last_name, phone, avatar_path) on public.profiles to authenticated;  -- AC-002-07

-- Helper: users whose profiles the caller may see (self + members of tenants where the caller has
-- user.view). SECURITY DEFINER for the same recursion reason as the other helpers; only reveals ids.
create function private.visible_profile_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select auth.uid()
  union
  select m.user_id
    from public.memberships m
   where m.tenant_id in (select private.tenant_ids_with_permission('user.view'));
$$;
grant execute on function private.visible_profile_ids() to authenticated, service_role;

-- tenants ----------------------------------------------------------------------------------------
create policy tenants_select on public.tenants for select to authenticated
  using (id in (select private.active_tenant_ids()) or (select private.is_platform_admin()));

-- branches ---------------------------------------------------------------------------------------
create policy branches_select on public.branches for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()) or (select private.is_platform_admin()));
create policy branches_insert on public.branches for insert to authenticated
  with check (tenant_id in (select private.tenant_ids_with_permission('branch.manage')));
create policy branches_update on public.branches for update to authenticated
  using (tenant_id in (select private.tenant_ids_with_permission('branch.manage')))
  with check (tenant_id in (select private.tenant_ids_with_permission('branch.manage')));
-- No delete policy: branches are suspended, never deleted.

-- profiles ---------------------------------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (id in (select private.visible_profile_ids()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- platform_admins --------------------------------------------------------------------------------
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_platform_admin()));

-- memberships ------------------------------------------------------------------------------------
-- Own memberships are always visible (including suspended ones, so the app can explain the state).
create policy memberships_select on public.memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or tenant_id in (select private.tenant_ids_with_permission('user.view'))
  );

-- permissions: the catalogue is non-sensitive reference data for any signed-in user ---------------
create policy permissions_select on public.permissions for select to authenticated
  using ((select auth.uid()) is not null);

-- roles: system templates for any signed-in user; custom roles for active members of the tenant ----
create policy roles_select on public.roles for select to authenticated
  using (
    (tenant_id is null and (select auth.uid()) is not null)
    or tenant_id in (select private.active_tenant_ids())
  );

-- role_permissions: visible when the role is visible (roles RLS applies inside the subquery) --------
create policy role_permissions_select on public.role_permissions for select to authenticated
  using (exists (select 1 from public.roles r where r.id = role_id));

-- membership_roles -------------------------------------------------------------------------------
create policy membership_roles_select on public.membership_roles for select to authenticated
  using (
    membership_id in (select m.id from public.memberships m where m.user_id = (select auth.uid()))
    or tenant_id in (select private.tenant_ids_with_permission('user.view'))
  );

-- audit_events -----------------------------------------------------------------------------------
create policy audit_events_select on public.audit_events for select to authenticated
  using (
    tenant_id in (select private.tenant_ids_with_permission('audit.view'))
    or (select private.is_platform_admin())
  );
