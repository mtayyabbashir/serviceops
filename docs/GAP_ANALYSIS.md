# Frontend-to-Backend Gap Analysis

For each functional area: what the prototype shows, and what the production system needs (services, interfaces, database entities, permissions, validations and tests). Screen IDs are from [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md), rule IDs from [BUSINESS_RULES.md](BUSINESS_RULES.md), permission codes from [PERMISSIONS.md](PERMISSIONS.md).

**Interface key:** **RLS** = Supabase Data API read protected by RLS (from Server Components using the user's session) · **SA** = Next.js Server Action / Route Handler (validated with Zod, user-scoped client) · **RPC** = PostgreSQL function (transactional, `security invoker` unless justified) · **ADM** = server-only privileged call with the Supabase secret key (justified per operation).

## A. Foundation (all missing; mandatory)

| Area | Screens | Backend services | Interfaces | Entities | Permissions | Key validations | Test scenarios |
|---|---|---|---|---|---|---|---|
| Authentication | NEW-01, 02, 05, 06, 07 | `identity` module: session (`@supabase/ssr`), route protection (`proxy.ts`), account-state guard | Supabase Auth; SA for login/logout/recovery; `/auth/confirm` route | `auth.users` (Supabase), `profiles` | none (public pages) / authenticated | Email format, password policy (BR-ID-10), safe `next` redirect, no enumeration (BR-ID-09) | Login ok/bad, enumeration-safe messages, recovery happy/expired, unsafe redirect rejected, session expiry, protected route redirects |
| Organization context | NEW-08, UI-01 | `tenancy` module: active-tenant resolution from membership, not from the client | RLS on `memberships` | `tenants`, `memberships` | membership | Active tenant must be an *active* membership of the user | User with 2 tenants switches; forged tenant ID rejected |
| Roles & permissions | SCR-26 | `access` module: permission catalogue, role CRUD, delegation check | RLS read; RPC `save_role`, `assign_roles` | `permissions`, `roles`, `role_permissions`, `membership_roles` | `role.view`, `role.manage` | BR-RL-01..05; system roles immutable; cannot grant above own set | Escalation attempts, system role edit refused, archive-in-use refused |
| User management | SCR-13 (user part), NEW-09 | `users` module: list/search members, change roles, suspend/reactivate/deactivate, last-admin guard | RLS read (view `member_directory`); RPC `set_membership_status`; ADM sign-out on deactivate | `memberships`, `profiles`, `membership_roles`, `audit_events` | `user.view`, `user.manage`, `user.suspend` | BR-ID-05, BR-ID-06 | Last admin protected, suspended user blocked on next request, cross-tenant edit refused |
| Invitations | NEW-03, 04, 09 | `onboarding` module: create/resend/revoke/accept, expiry, reconciliation | SA `inviteUser`, `resendInvitation`, `revokeInvitation`; `/invite/[token]` (GET = view, POST = accept); RPC `accept_invitation`; ADM `generateLink` + `verifyOtp` for new identities | `invitations`, `memberships`, `email_messages`, `audit_events` | `user.invite` (+ delegable roles) | BR-ID-01..04; email normalized; role bound server-side; single pending per tenant/email; rate limits | Expired/revoked/used token refused, role tampering refused, scanner GET has no effect, existing user joins second tenant, duplicate invite blocked |
| Email | (indirect) | `email` module: provider interface, Resend adapter, templates, outbox, retries, webhooks, suppression | Internal service; Route Handler `/api/webhooks/resend` (Svix-verified); Cron `/api/jobs/email-outbox` | `email_messages`, `email_events`, `email_suppressions` | none (server-only) | Recipient validation, header-injection-safe, idempotency key, suppression check | Template render snapshots, retry/backoff, duplicate webhook idempotent, bad signature 401, suppressed address not sent |
| Audit | SCR-29 | `audit` module: append-only writer + reader | RPC `log_audit_event` (definer, insert-only); RLS read | `audit_events` | `audit.view` | No secrets/tokens in metadata | Tamper attempts (update/delete) refused for all roles |
| Platform admin & bootstrap | SCR-02 (onboarding), NEW-10 | `platform` module: tenant provisioning, owner invitation, one-time bootstrap script | SA (platform admin only, MFA aal2); bootstrap CLI script using the secret key locally | `platform_admins`, `tenants`, `branches`, `invitations` | platform grant | BR-TN-01..03, BR-ID-07 | Non-platform user cannot provision; bootstrap refuses when an admin exists |

## B. Business modules (frontend-only today)

| Area | Screens | Services | Interfaces | Entities | Permissions | Validations / rules | Critical tests |
|---|---|---|---|---|---|---|---|
| Tenant settings & branches | SCR-16, 24 | `organization` | RLS + SA | `tenants`, `tenant_settings`, `branches` | `settings.manage`, `branch.manage` | BR-WF-06, settings ranges | Branch admin cannot edit org settings |
| Services & resources | SCR-12, 15 | `catalog` | RLS + SA | `services`, `resources` | `service.manage`, `resource.manage` | BR-WF-05, BR-WF-07 | Referenced rows deactivate, not delete |
| Staff & schedules | SCR-13 (employee), 14 | `workforce` | RLS + SA/RPC | `staff_members` (links to membership, optional), `staff_shifts`, `roster_shifts`, `leave_requests` | `staff.manage`, `roster.manage`, `leave.request`, `leave.approve` | BR-WF-01..04 | One roster per provider/date (unique), own-leave only |
| Customers | SCR-10 | `customers` | RLS + SA; RPC `search_customers` (minimal fields, rate-limited) | `customers` | `customer.view`, `customer.create`, `customer.update`, `customer.export` | BR-CU-01..04 | Booking agent sees minimal fields; export audited |
| Booking & availability | SCR-07, 08, 31 | `scheduling`: availability engine + atomic reservation | RPC `get_availability`, `create_appointment`, `reschedule_appointment`, `cancel_appointment` | `appointments`, `appointment_resources`; exclusion constraints on `tstzrange` per provider/resource | `appointment.view`, `appointment.create`, `appointment.update`, `appointment.cancel`, `availability.view` | BR-BK-01..14 | **Concurrent double-booking test** (parallel RPCs), time-zone correctness, medical capacity |
| Front desk | SCR-09 | `visits` | RPC `transition_appointment` | `appointments`, `appointment_status_history` | `appointment.status.update` | BR-AP-01..06 | Illegal transition refused; provider only own |
| Payments & refunds | SCR-18, 09 | `billing` | RPC `record_payment`, `record_refund` (row lock on invoice) | `invoices`, `payments`, `refunds` (bigint paisa) | `payment.record`, `payment.refund`, `finance.view` | BR-PY-01..08 | Overpayment race (parallel), refund cap, unique receipt |
| Packages | SCR-19 | `packages` | RPC `sell_package`, `consume_session` | `packages`, `customer_entitlements`, `entitlement_usages` | `package.manage`, `package.sell` | Atomic decrement, expiry | Last-session double consume |
| Inventory | SCR-20 | `inventory` | RLS + RPC `receive_purchase_order` | `stock_items`, `purchase_orders`, `stock_movements` | `inventory.manage` | Non-negative stock | Receive twice refused |
| Messaging | SCR-21 | `notifications` (later WhatsApp adapter) | SA | `message_templates`, `notification_jobs` | `messaging.manage` | Opt-in, template length ≤ 1000 | No send without opt-in |
| Leads, tasks, workflows, analytics, integrations, support, verticals, customer portal | SCR-11, 17, 22, 23, 27, 4, 25, 32–35 | Later waves | — | — | — | — | — |

## C. Cross-cutting gaps

| Gap | Required |
|---|---|
| URL routing | Real routes (`/app/[tenant]/appointments`, …) for deep links, browser history and per-page titles |
| Persistence & concurrency | PostgreSQL with constraints; optimistic version columns on editable records |
| Time zones | Store `timestamptz`; compute availability in the branch time zone |
| Money | `bigint` paisa; formatting in UI only |
| IDs | `uuid` (`gen_random_uuid()`) |
| Error/loading states | New: network errors, skeletons, retry; reuse the toast and empty-state styles |
| Exports | Server-side, permission-checked, audited, row-capped |
| Observability | Request IDs, structured logs, Vercel + Supabase logs, error alerts |
| Demo artifacts | Remove the role switcher, demo tour and reset from the production build; keep the prototype for UX reference |
