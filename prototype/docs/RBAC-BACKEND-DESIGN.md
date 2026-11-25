# Proposed backend security design for ServiceOps roles and permissions

**Frontend status:** interactive simulation only. Do not expose this demo to real customer records.

## Core data model

- `tenants` → SaaS customers, feature entitlements and configured service industries.
- `users` → verified identities; users may belong to multiple tenants.
- `memberships` → `(user_id, tenant_id, status)` including invitation, active, locked, revoked.
- `roles` → tenant-owned custom roles or protected system templates, version, status, description.
- `permissions` → stable server-owned permission codes (`appointment.create`, `customer.create`, `payment.record`, etc.).
- `role_permissions` → role-to-permission link; permissions never supplied solely by a browser payload.
- `membership_roles` → role assignments with optional `branch_id`, effective period and actor.
- `audit_events` → who changed what, when, which tenant, role and policy snapshot.

## Authorization policy

Use RBAC for permissions + ABAC for organization, branch, ownership and object-level scope. For example `appointment.create` requires tenant membership, active assignment to booking branch, allowed service, and conflict-free atomic scheduling. `customer.create` should permit limited customer creation directly from Quick Booking; `customer.export` and `customer.delete` are distinct permissions. Never infer authorization from viewport width or user-agent. Mobile view is a preference/presentation setting.

## Mobile Booking Agent template

- Allow `appointment.create`, `customer.search_minimal`, `customer.create_minimal`, and `availability.read` for assigned branch.
- Do not allow `appointment.cancel`, `appointment.update`, `payment.record`, `invoice.refund`, `staff.manage`, `role.manage`, `roster.publish`, `settings.update`, `analytics.view`, or bulk exports by default.
- Return minimal customer matching results (name + masked/necessary phone data). Avoid exposing unrelated medical information.
- The current browser demo uses the broader `edit_appointment` and `edit_customer` flags for its existing workflows; **split these flags** into precise create/read/update/delete permissions in the backend and full-scale app.

## Server safeguards

- Enforce authorization on *every* API call including exports, webhooks, booking holds, search and document access.
- Protect platform-admin access separately from tenant admins.
- Recheck permissions and tenant/branch boundaries for every request; do not rely on hidden UI.
- Invite users through one-time expiring links; verify email/phone; implement MFA for privileged accounts.
- Make role changes auditable and revoke outstanding sessions when necessary.
- Prevent privilege escalation (role creators cannot grant higher rights than policy permits); protect system roles.
- Use database transactions/unique constraints/advisory locking to prevent appointment double-booking.
- Log permission denials and configuration changes; rate-limit phone/customer search to protect personal data.
