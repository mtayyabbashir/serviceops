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
