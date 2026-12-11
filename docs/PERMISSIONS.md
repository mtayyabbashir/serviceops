# Permissions Matrix (proposed)

Authorization is **permission-based**: code and policies check permission codes (`appointment.create`), never role names. Roles are bundles of permissions. System roles (global, read-only) reproduce the prototype's personas; tenants can create custom roles (prototype v1.2 feature). Enforcement happens in three places: UI (convenience), server (Zod + permission check), and database (RLS / RPC). The database layer alone must be sufficient to block unauthorized data access.

## 1. Permission catalogue (v1)

Prototype flag → split permissions (as the prototype's own RBAC document requested). ★ = high privilege (needs full view mode; MFA `aal2` when D-07 is approved).

| Module             | Codes                                                                                                                                                                           | From prototype flag                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Appointments       | `appointment.view`, `appointment.view_own`, `appointment.create`, `appointment.update`, `appointment.cancel`, `appointment.status.update`, `availability.view`, `calendar.view` | `edit_appointment`, `view_calendar`                     |
| Front desk         | `frontdesk.view`                                                                                                                                                                | `view_frontdesk`                                        |
| Customers          | `customer.search_minimal`, `customer.view`, `customer.create`, `customer.update`, `customer.export`★, `customer.delete`★                                                        | `edit_customer`                                         |
| Payments           | `payment.record`, `payment.refund`★, `finance.view`, `finance.manage`★                                                                                                          | `record_payment`, `manage_finance`                      |
| Workforce          | `staff.view`, `staff.manage`, `roster.manage`, `leave.request`, `leave.approve`                                                                                                 | `edit_staff`, `manage_roster`                           |
| Catalog & settings | `service.manage`, `resource.manage`, `branch.view`, `branch.manage`★, `settings.manage`★                                                                                        | `manage_settings`                                       |
| Growth             | `lead.manage`, `inventory.manage`, `package.manage`, `package.sell`, `messaging.manage`★, `workflow.manage`★, `analytics.view`                                                  | `manage_leads`, `manage_inventory`, `manage_automation` |
| Users & access     | `user.view`, `user.invite`★, `user.manage`★, `user.suspend`★, `role.view`, `role.manage`★, `role.assign`★                                                                       | `edit_staff`, `manage_roles`                            |
| Audit              | `audit.view`★                                                                                                                                                                   | —                                                       |
| Tasks              | `task.view_own`, `task.manage`                                                                                                                                                  | —                                                       |

Foundation waves seed only the codes that the delivered modules use; the rest are added with their modules.

## 2. System role matrix (Foundation scope)

O = organization scope · B = branch scope (limited to the assigned branch) · own = only records assigned to the user · — = none

| Permission                     | Business Admin | Branch Manager         | Receptionist | Service Provider | Cashier | Mobile Booking Agent |
| ------------------------------ | -------------- | ---------------------- | ------------ | ---------------- | ------- | -------------------- |
| Scope                          | O              | B                      | B            | B                | B       | B                    |
| appointment.view               | ✓              | ✓                      | ✓            | own              | ✓       | —                    |
| appointment.create             | ✓              | ✓                      | ✓            | ✓                | —       | ✓                    |
| appointment.update / cancel    | ✓              | ✓                      | ✓            | own (update)     | —       | —                    |
| appointment.status.update      | ✓              | ✓                      | ✓            | own              | —       | —                    |
| customer.search_minimal        | ✓              | ✓                      | ✓            | own              | ✓       | ✓                    |
| customer.view / update         | ✓              | ✓                      | ✓            | own (view)       | view    | —                    |
| customer.create                | ✓              | ✓                      | ✓            | —                | —       | ✓ (minimal)          |
| customer.export                | ✓              | ✓                      | —            | —                | —       | —                    |
| payment.record                 | ✓              | ✓                      | ✓            | —                | ✓       | —                    |
| payment.refund                 | ✓              | ✓                      | —            | —                | ✓       | —                    |
| finance.view                   | ✓              | ✓                      | —            | —                | ✓       | —                    |
| staff.manage / roster.manage   | ✓              | ✓                      | —            | —                | —       | —                    |
| leave.request                  | ✓              | ✓                      | ✓            | ✓                | ✓       | ✓                    |
| leave.approve                  | ✓              | ✓                      | —            | —                | —       | —                    |
| settings.manage, branch.manage | ✓              | —                      | —            | —                | —       | —                    |
| branch.view (FEAT-010)         | ✓              | ✓ (own branch)         | —            | —                | —       | —                    |
| user.view                      | ✓              | ✓ (branch)             | —            | —                | —       | —                    |
| user.invite / role.assign      | ✓              | ✓ (branch roles ≤ own) | —            | —                | —       | —                    |
| user.manage / user.suspend     | ✓              | ✓ (branch, not admins) | —            | —                | —       | —                    |
| role.manage                    | ✓              | —                      | —            | —                | —       | —                    |
| audit.view                     | ✓              | —                      | —            | —                | —       | —                    |

The Branch Manager's prototype access to refunds, inventory and marketing is preserved in later waves. This matrix is a **proposal for approval** (decision D-06): it fixes the prototype's ungated refund and gives Receptionists no refunds.

**Platform Admin** is not a tenant role. It is a `platform_admins` grant (MFA required) giving the platform console: tenant provisioning, plan/status, platform audit. It grants **no** implicit read access to tenant business data; support access is a later, audited "break-glass" feature.

**Customer** accounts (portal) are out of Foundation scope (decision D-05).

### Scope semantics (implemented in FEAT-002)

- A permission granted by an **organization-scoped** role applies to the whole business.
- A permission granted by a **branch-scoped** role applies to that branch only, wherever data belongs to a branch. For example, a Branch Manager with `user.view` sees only members assigned to their branch, and does not see the Business Admin.
- Data that belongs to the whole business (customers, the service catalogue, packages, leads) is not split by branch. A branch-scoped grant of `customer.export` therefore exports the business's customers, as the matrix approves.
- Grants on a **suspended branch** confer nothing.
- Catalogue (FEAT-011): every active member reads services and prices; resources are visible only in branches where the reader holds a role. A branch-scoped `service.manage` changes only services offered exclusively within its branches (D11-3); `resource.manage` applies to the resource's branch.
- Business-wide settings and branch changes (`settings.manage`, `branch.manage`) count only when held through an **organization-scoped** role (FEAT-010 D10-3), like role management (D4-9). This includes switching the customer portal on or off (SEC-DB-01, 2026-12-11).

### Additional Branch Manager grants preserved from the prototype

`appointment.view_own` (2026-12-07, FEAT-005): branch managers already see every appointment at their branch through `appointment.view`; holding the narrower code as well lets them invite and assign Service Providers at their branch under the no-escalation rule. At their branches nothing changes (every check is an OR with `appointment.view`). The one widening: a manager who is also a staff profile with bookings at another branch now sees those own bookings and their notifications, which is their own data.

`service.manage`, `resource.manage`, `lead.manage`, `inventory.manage`, `package.manage`, `package.sell`, `analytics.view`, `task.manage`. `messaging.manage` (high privilege, business-wide) is **not** granted; a product decision is needed if Branch Managers should run campaigns (Wave 3). The exact grants of every system role are asserted by `supabase/tests/020_access_scope_and_integrity.test.sql`.

## 3. Delegation rules

- A user may assign a role only if every permission in the role is in their own effective permission set for that tenant (and branch, for branch-scoped grants).
- `business_admin` can be assigned only by a Business Admin or platform onboarding.
- Custom roles are managed only by people holding `role.manage` business-wide. Every permission in a custom role must be one the editor holds business-wide, and a role can be edited, archived or restored only by someone holding everything it contains (FEAT-004 D4-9, D4-10). System roles cannot be edited.
- Custom roles are visible to people who can view, manage or assign roles or view the team, plus each person's own roles (D4-11).
- High-privilege permissions cannot be placed in `view_mode = 'mobile'` roles (prototype rule BR-RL-02).

## 4. Enforcement map

| Layer    | Mechanism                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| UI       | `usePermissions()` hides navigation/actions (the prototype's `navForRole` derives from permissions, not role names) |
| Server   | `requirePermission(tenantId, code)` in every Server Action / Route Handler                                          |
| Database | RLS via `private.has_permission` / `has_branch_permission`; privileged mutations only via RPC                       |
| Storage  | Storage policies call the same helpers on path prefix `tenant_id/`                                                  |

## Privileged operations

FEAT-030 exception: the versioned external read API uses the server-only `integration_read` RPC after bearer parsing and IP throttling; the database verifies the credential hash, scope, expiry, issuing user's live organization permissions and branch restriction. The cron-secret-protected webhook worker uses only `integration_claim`, `integration_send_allowed`, and `integration_finish`; outbound destinations must be explicitly approved per tenant, signed, and checked against public IPv4 addresses. Neither path permits arbitrary privileged table queries.

The only operations allowed to use the Supabase **secret key** (server-only `lib/supabase/admin.ts`):

| Operation                                                                                                                                                                                                                                                              | Why privileged                                                                                           | Guard                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invitation preview and acceptance (`invitation_preview`, `accept_invitation`, `expire_invitations`, `invitation_configure`: service_role only) and the identity step: `auth.admin.createUser` (email confirmed, no password) + `generateLink(magiclink)` → `verifyOtp` | Admin Auth API; the invitee may have no account or session yet                                           | Token hash of a pending invitation; POST only; 10/15 min per IP and per token; existing accounts must sign in as the invited email; audit (FEAT-006) |
| Ban + global sign-out on full deactivation                                                                                                                                                                                                                             | Admin Auth API                                                                                           | `user.manage` in the caller's tenant + user has no other active membership                                                                           |
| Read auth email/last sign-in for the member directory                                                                                                                                                                                                                  | `auth` schema                                                                                            | Restricted definer function, members of permitted tenants only                                                                                       |
| Reset a member's MFA factors                                                                                                                                                                                                                                           | Admin Auth API                                                                                           | `user.manage` + `aal2` + audit                                                                                                                       |
| Sign-in rate limiting and auth audit events (`check_rate_limit`, `rate_limit_count`, `rate_limit_reset`, `record_audit_event`)                                                                                                                                         | Must run before/independently of a user session; audit must not be forgeable by users                    | Server Action only; email stored as SHA-256; `record_audit_event` accepts only `auth.*` actions                                                      |
| Settings/branch-change throttling and denial audit (FEAT-010: key `settings:attempt:<user>`, `access.settings_change.denied`, `access.branch_change.denied`)                                                                                                           | Same reason as role changes                                                                              | Same guard                                                                                                                                           |
| Role-change throttling and denial audit (`check_rate_limit` key `role:attempt:<user>`, `record_audit_event` with `access.*` + `denied`)                                                                                                                                | The database refusal rolls back its own transaction, so attempts and denials must be recorded outside it | Server Action only, after `getUser()`; `record_audit_event` accepts only `auth.*` events and `access.*` denials                                      |
| Platform-console throttling and denial audit (`check_rate_limit` key `platform:attempt:<user>`, `access.platform_tenant.denied`)                                                                                                                                       | Same reason as role changes: refusals roll back their own transaction                                    | Server Action only, after `getUser()`                                                                                                                |
| Email outbox worker and Resend webhooks (`/api/jobs/email-outbox`, `/api/webhooks/resend`); `email_enqueue` from trusted server code                                                                                                                                   | Background, no user session; email tables have no API writes; `email_*` functions: `service_role` only   | Worker: Bearer `CRON_SECRET` (constant time). Webhook: Svix signature, 5 min. Enqueue: after caller's check                                          |
| Email address erasure (`email_erase_address`, FEAT-007 D7-18)                                                                                                                                                                                                          | Deletes another person's email records                                                                   | Operator only, on a verified request; audited without the address                                                                                    |
| Platform bootstrap script (`pnpm bootstrap:platform-admin` → `bootstrap_platform_admin`, service role only)                                                                                                                                                            | One-time, run by an operator                                                                             | Host confirmation; refuses if a platform admin exists (checked under a table lock); audited                                                          |

### Customer access

The minimal customer lookup returns only ID, name and masked phone through an audited, rate-limited RPC. Direct customer table reads require `customer.view`. The server records denied export and erasure attempts separately from the refused transaction so the audit record survives rollback.
