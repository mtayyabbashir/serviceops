# FEAT-004: Technical Specification

- **RPCs** (`public`, `security definer`, `search_path = ''`, executable by `authenticated`, added to the reviewed-RPC guard list):
  - `save_custom_role(p_tenant_id, p_role_id, p_name, p_description, p_scope, p_view_mode, p_permissions text[], p_expected_version)` returns `roles`.
    - Checks: `private.has_permission(tenant, 'role.manage')` (includes MFA and D-07 via the existing helpers); every code is in the catalogue and in `private.delegable_permissions(tenant)`; the name is not a built-in name; ≤ 50 active custom roles; version match on update; the role belongs to the tenant.
    - Writes role and grants in one transaction, then audits with before/after.
  - `set_custom_role_status(p_role_id, p_status, p_expected_version)`: archive (refused while assigned) / restore, audited.
  - **Why definer:** the role tables have no API write privileges by design (FEAT-002). These functions are the only, fully checked write path.
- **Read:** existing RLS (roles visible to active members; grants visible when the role is visible). Assigned-user counts come from `role_assignment_counts(p_tenant_id)`, a definer RPC that returns counts only, for callers with `role.view`.
- **UI:** `src/app/app/[tenant]/permissions/page.tsx` (server; `requireWorkspace` + `role.view`), client `RoleEditor` modal (the prototype's `permission-choice` markup, grouped by module), archive/restore buttons. Server actions in `src/modules/access/actions.ts` (Zod; call RPCs with the user client; map error codes to messages).
- **Errors:** RPCs raise `P0001` with stable message keys (`role_name_taken`, `role_name_reserved`, `permission_not_delegable`, `role_version_conflict`, `role_in_use`, `role_limit_reached`, `forbidden`); actions map these to UI text.

## After the Stage 8 review (migration `…_feat004_review_hardening.sql`)

- Manager check: `private.can_manage_roles(tenant)`, true only for organization-scoped `role.manage` grants.
- Delegation: `private.non_delegable(tenant, codes)` checks against `private.org_delegable_permissions` (organization-scoped roles assigned without a branch) for **all** role scopes; edits, archive and restore also require the role's existing codes to be delegable (`role_exceeds_your_access`).
- Names: `private.normalize_role_name` collapses Unicode whitespace and refuses control/invisible characters; mirrored by `src/modules/access/role-name.ts`.
- Concurrency: the tenant row is locked before counting (cap) and a concurrent duplicate name maps to `role_name_taken`; role rows are locked only after the permission check.
- `public.my_grantable_permissions(tenant)` feeds the editor; `role_assignment_counts` counts every assignment row (same rule as the archive guard).
- Refusals: the server action counts every attempt (`role:attempt:<user>`, 60/hour, before the RPC) and records `access.role_change.denied` / `access.role_status.denied` through `record_audit_event`, which now also accepts `access.*` events with outcome `denied`.
- RLS: `roles_select` narrowed (D4-11) using `private.my_role_ids()`.
