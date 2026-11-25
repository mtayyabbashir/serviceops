# Full-scale scope vs. prototype coverage

The existing product blueprint describes **227 features**, **97 processes**, **55 business rules** and **12 industry-specific extension packs**. The prototype renders the catalogs in the app, but the feature-count is **not** a count of fully implemented functions.

| Domain | Working in this browser prototype | Requires backend / additional development |
|---|---|---|
| SaaS tenant and subscriptions | Onboarding wizard, tenant records, plan/status preview, demo organization switching | Real registration/verification, metered billing, entitlements, grace periods, safe tenant closure |
| Identity and RBAC | Seven role-specific menus, employee booking scoping, permission matrix | Real authentication, MFA, trusted session management, server-side RBAC, custom roles, SSO/SCIM |
| Organization settings | Business data, branch hours, booking policies, staff/service setup | Versioned overrides, dynamic pricing, approval workflow, tax configuration |
| Customers | CRUD, history, notes, tags, opt-in, search, CSV export | Advanced household/dependant consent, governed imports, data-subject requests and durable merges |
| Leads and sales | CRUD, five-stage pipeline, source, estimated value, winning to customer | Real inbound channels, automations, robust sales analytics and attribution |
| Appointments | Create, edit, day/week calendar, basic recurring, validation, cancellation | Transactional locking, distributed holds, external sync, waitlists, sophisticated recurrence and capacity optimization |
| Front desk | Booking confirmation, check-in, service start/complete, no-show states, checkout | Device/kiosk check-in, realtime multi-device queue, queue priorities, formal day close |
| Workforce | Employee CRUD, shifts, leave approval, scoped provider schedule | Payroll, commissions approval, time clock, shift swaps, labor rules |
| Resources | Inventory of rooms/chairs/devices, availability/conflicts, capacity, maintenance status | Reservations across multi-service workflows and maintenance intervals; distributed consistency |
| Payments | Browser-local payments, refunds, invoice-like references and reporting | Real gateway capture, reconciliation, accounting/ledger, settlement, tax and secure refunds |
| Packages | Catalog, package sale, entitlements, session consumption | Membership renewal schedule, voucher cryptography, concurrent session consumption and reversals |
| Inventory | Item CRUD, low-stock alerts, PO creation and receiving | Warehousing, supplier integration, expiry tracking, transfers, stock audit and approvals |
| Messaging | Campaign records, template previews, simulated sends | WhatsApp Cloud API, SMS/email delivery, inbound chat, opt-out enforcement at provider, delivery tracking |
| Workflow automation | Create/edit/enable local rules; selected events create local tasks/notifications | Durable event bus, job queues, retries, tenant-safe triggers, conditional flows |
| Reports | Local KPIs, status mix, revenue trend, service performance, CSV export | Data warehouse, accounting definitions, scheduled BI and governed permissions |
| Customer portal | Booking, rescheduling, cancellation, packages, profile | Secure customer identity, real payment, account verification, push notifications |
| API and integrations | Sandbox toggles, informational API outlines | Actual authenticated APIs, webhook signing/delivery, secret storage, versioned SDKs |
| Enterprise multi-location | Multiple branches, branch-scoped role experience, owner overview | Franchise contracts, delegated rights, organizational inheritance, enterprise policy versioning |
| Security and privacy | Sanitized text display, limited role-aware UI, demo activity log | Production encryption, threat modeling, audit integrity, retention, legal/compliance assessment |
| SaaS support | Support ticket CRUD, plan preview, platform dashboard | Safe support impersonation, incident management, usage quotas and customer-success tools |
| Industry packs | 12 detailed packs displayed; preview enable/disable | Specialist workflows such as clinical charts, case files, vehicle jobs, class rosters, pet records |

## Recommended engineering next steps

1. Confirm the MVP workflow and role matrix with 3–5 pilot businesses.
2. Convert the scheduling engine to server-backed transactional reservations and validated state transitions.
3. Add authentication, tenant isolation, object permissions and durable audit trails.
4. Implement entity schemas, migrations, event outbox and background jobs.
5. Integrate messaging and payment providers with idempotency and reconciliation.
6. Test high-risk concurrency, leave/resource conflicts, refunds, package sessions and data boundaries.
7. Introduce optional vertical modules based on validated demand, not just configuration toggles.

For the current prototype, every 'Interactive demo' label refers to an approximate navigation/workflow mapping, not formal verification of a complete requirement. Use user stories and acceptance tests for implementation planning.
