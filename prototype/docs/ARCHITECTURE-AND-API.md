# Backend handoff blueprint (proposed, not implemented)

## Recommended architecture

**Frontend:** Component-based React/Next.js application or equivalent, using the current prototype as a UX/reference model. Establish shared components, typed schemas, accessibility standards and end-to-end testing.

**Backend:** Modular monolith as an initial deployment. Modules: identity, tenants, organization configuration, customers/CRM, appointments, workforce/resources, visits, billing/payments, packages, inventory, notifications, analytics and platform support.

**Storage:** PostgreSQL with strict tenant-scoped records and referential integrity; object storage for permitted documents/media; optional Redis for queues/cache but not as the booking source of truth.

**Event processing:** Transactional outbox, durable background worker and idempotent consumers for confirmation/reminder tasks and integrations.

**External providers:** Payment gateway(s), officially supported WhatsApp Business integration, SMS/email service, calendar and accounting adapters.

## Suggested core API surface

| Verb | Endpoint | Purpose |
|---|---|---|
| POST | `/v1/tenants` | Provision a verified business tenant |
| GET | `/v1/tenants/:id` | Retrieve tenant and subscription state |
| POST | `/v1/staff/invitations` | Invite branch-scoped staff |
| GET | `/v1/branches` | List tenant branches |
| GET | `/v1/services` | List eligible bookable services |
| POST | `/v1/resources` | Register bookable equipment/rooms |
| GET | `/v1/customers` | Search permitted customer records |
| POST | `/v1/customers` | Create a customer with consent preferences |
| GET | `/v1/availability` | Return slots for service, provider, branch, date |
| POST | `/v1/appointments` | Reserve slot using idempotent atomic transaction |
| PATCH | `/v1/appointments/:id` | Reschedule, reassign, or modify appointment with version check |
| PATCH | `/v1/appointments/:id/status` | Validate visit state transition |
| GET | `/v1/appointments` | Filter by date, branch, provider, status |
| POST | `/v1/checkout` | Generate invoice and payment intent |
| POST | `/v1/refunds` | Validate and initiate approved refund |
| POST | `/v1/package-entitlements` | Sell/assign a package |
| POST | `/v1/entitlements/:id/consume` | Atomically decrement session balance |
| POST | `/v1/leave-requests` | Submit staff time-off request |
| POST | `/v1/inventory/purchase-orders` | Create supplier purchase order |
| GET | `/v1/reports/operational` | Scope-aware KPI query |
| GET | `/v1/audit` | Authorized, paginated audit events |
| POST | `/v1/integrations/:id/webhooks` | Signed inbound provider callback |

Each mutating endpoint needs explicit permission checks, validation, duplicate prevention, optimistic locking or transactional constraints, audit provenance, and stable error codes. Never trust a tenant ID from the browser without verifying the authenticated principal's membership.

## Appointment booking invariant

Given an appointment A with requested `[start, end)` interval:

1. Resolve branch working hours, lead time, service duration and buffers.
2. Identify eligible providers by service skill, shift and approved leave.
3. Resolve required resources (room/device/seat/capacity).
4. In one database transaction, lock/check all affected reservation intervals, insert booking and resource allocations, and create an outbox event.
5. Commit. Publish notifications only after commit; never use a notification response to determine booking success.
6. Return booking ID, current version, status and confirmed allocations.
7. For rescheduling, release prior allocations and reserve the new ones **atomically**, or retain the original booking if validation fails.

## Data contracts to define

Tenant, Subscription, Branch, User, MembershipRole, Staff, StaffShift, LeaveRequest, Service, Resource, ResourceBlock, Customer, Consent, Lead, Appointment, AppointmentService, AppointmentResource, Visit, Invoice, Payment, Refund, Package, CustomerEntitlement, StockItem, PurchaseOrder, Task, WorkflowRule, NotificationJob, Integration, SupportCase and AuditEvent.

## Integration and payment correctness

Use payment provider tokens (never raw card credentials), idempotency keys, webhook signatures, reconciliation jobs and integer minor-unit amounts. Prevent two independent purchase requests from consuming the same final package entitlement or equipment slot.

## Roadmap suggestion

- **Pilot:** Tenant setup, staff/resources, services, customers, atomic booking, visit status, single-method payments, basic reminders and reports.
- **Growth:** Packages, recurring/waitlist, marketing CRM, business integrations and inventory.
- **Enterprise:** Delegated multi-site administration, advanced permissions, accounting/reconciliation, analytics pipeline, provider portals and selected industry modules.

This document is a proposed engineering handoff. It is not a substitute for validated BRD/FRD, threat model, schema review, API spec, migration strategy, and customer acceptance tests.
