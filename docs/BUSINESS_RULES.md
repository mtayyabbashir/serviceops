# Business Rules

Rules **observed** in the prototype code (source: `prototype/assets/app.js`; function names given) plus rules **proposed** for the foundation modules. Observed rules are currently enforced only in the browser; each must be re-enforced server-side or in the database when its module is built. Rules marked _(gap)_ show an inconsistency in the prototype that needs a Product Owner decision or a fix.

Status: **O** = observed in the prototype · **P** = proposed (needs approval) · **A** = approved.

## Booking and availability (`validateBooking`)

| ID       | Rule                                                                                                                                                                                         | Status                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| BR-BK-01 | A booking needs a valid active branch and an active service in the tenant.                                                                                                                   | O                                     |
| BR-BK-02 | Date must be today or later; start time must be valid.                                                                                                                                       | O                                     |
| BR-BK-03 | Start must be at least `settings.leadHours` from now (lead time).                                                                                                                            | O                                     |
| BR-BK-04 | The full interval `[start, start + duration + buffer)` must fall within branch opening hours.                                                                                                | O                                     |
| BR-BK-05 | The provider must be active at the branch and working: a date-specific published roster overrides the regular shift; the day off, breaks and approved leave block.                           | O                                     |
| BR-BK-06 | A provider cannot have two overlapping non-cancelled bookings.                                                                                                                               | O                                     |
| BR-BK-07 | If the service needs a resource type, an active resource of that type at the branch must be free for the whole interval; resources in maintenance are unavailable.                           | O                                     |
| BR-BK-08 | If no provider is specified, the system picks the first eligible provider.                                                                                                                   | O                                     |
| BR-BK-09 | Medical tenants: a provider's bookings per day ≤ regular capacity, or ≤ regular + extra capacity when an extended shift is published for that date. Extra capacity never overrides overlaps. | O                                     |
| BR-BK-10 | Mobile Booking Agents may only book at their assigned branch.                                                                                                                                | O                                     |
| BR-BK-11 | Recurring weekly bookings are validated occurrence by occurrence; any failure rejects the series.                                                                                            | O                                     |
| BR-BK-12 | Customer self-booking is only allowed when `settings.allowOnline` is true and the service is online-bookable.                                                                                | O                                     |
| BR-BK-13 | Final booking must be **atomic**: no two concurrent requests may reserve the same provider or resource interval (database constraint).                                                       | P (required by prototype docs)        |
| BR-BK-14 | Times are interpreted in the tenant/branch time zone (`Asia/Karachi` default).                                                                                                               | P _(gap: setting stored but ignored)_ |

## Appointment lifecycle (`transitionAppointment`, `cancelBooking`)

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> confirmed
  pending --> cancelled
  confirmed --> checked_in
  confirmed --> no_show
  confirmed --> cancelled
  checked_in --> in_service
  checked_in --> no_show
  in_service --> completed
  completed --> [*]
  no_show --> [*]
  cancelled --> [*]
```

| ID       | Rule                                                                                                           | Status |
| -------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| BR-AP-01 | Only the transitions in the diagram are allowed.                                                               | O      |
| BR-AP-02 | Service Providers may update only their own assigned appointments.                                             | O      |
| BR-AP-03 | Booking-only roles cannot change status, edit or cancel.                                                       | O      |
| BR-AP-04 | Staff can cancel only `pending`/`confirmed` bookings.                                                          | O      |
| BR-AP-05 | Customers may cancel/reschedule only their own bookings, and only ≥ `settings.cancelHours` before start.       | O      |
| BR-AP-06 | Entering `confirmed` queues a booking confirmation (if enabled); `completed`/`no_show` trigger workflow rules. | O      |

## Payments and refunds (`submitPayment`, `submitRefund`, `invoiceTotals`)

| ID       | Rule                                                                                                                               | Status                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| BR-PY-01 | Amount must be positive; the customer must belong to the tenant; a linked appointment must belong to the same customer and tenant. | O                                 |
| BR-PY-02 | Payment cannot exceed the outstanding balance; fully settled invoices accept no payment.                                           | O                                 |
| BR-PY-03 | Receipt reference is unique per tenant.                                                                                            | O                                 |
| BR-PY-04 | Balance = appointment amount − paid + refunded.                                                                                    | O                                 |
| BR-PY-05 | Refund ≤ original payment − refunds already made.                                                                                  | O                                 |
| BR-PY-06 | Refunds require a dedicated permission.                                                                                            | P _(gap: prototype has no check)_ |
| BR-PY-07 | Money stored as integer paisa (`bigint`); PKR. No floats.                                                                          | P                                 |
| BR-PY-08 | Payment methods: Cash, Card, Bank transfer, JazzCash, Easypaisa (recorded, not processed).                                         | O                                 |

## Workforce and configuration

| ID       | Rule                                                                                                                                                                                                                                                                     | Status                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| BR-WF-01 | Shift end > shift start; break inside the shift; one date roster per provider per date.                                                                                                                                                                                  | O                                      |
| BR-WF-02 | Extended shifts only when medical extended shifts are enabled in settings, and they must end after the regular shift.                                                                                                                                                    | O                                      |
| BR-WF-03 | Leave end ≥ start; approved leave blocks bookings. Providers can request leave only for themselves.                                                                                                                                                                      | O                                      |
| BR-WF-04 | Medical extra patient capacity is 0–30.                                                                                                                                                                                                                                  | O                                      |
| BR-WF-05 | Staff, services and resources referenced by appointments are **deactivated, not deleted**.                                                                                                                                                                               | O                                      |
| BR-WF-06 | Branch closing time > opening time.                                                                                                                                                                                                                                      | A (FEAT-010: DB check + `save_branch`) |
| BR-WF-08 | A business keeps at least one active branch; branch names are unique per business (case and spaces ignored).                                                                                                                                                             | A (FEAT-010)                           |
| BR-WF-09 | Business settings accept only known keys and ranges: hours HH:MM with close > open; slot 10/15/20/30/45/60 min; cancellation and lead time 0–168 h; deposit 0–100 % (≥ 1 % if required); daily capacity 1–100; extra patients 0–30; extended shifts for healthcare only. | A (FEAT-010)                           |
| BR-WF-07 | Service duration and price > 0; package sessions and validity > 0.                                                                                                                                                                                                       | O                                      |

## Customers

| ID       | Rule                                                                                                                   | Status |
| -------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| BR-CU-01 | Name and a valid phone are required. Several customers may share a phone number (families); each is a separate record. | O      |
| BR-CU-02 | Phone numbers are normalized (`+92`/`0092` → `0…`) for matching.                                                       | O      |
| BR-CU-03 | Marketing messages only go to opted-in customers.                                                                      | O      |
| BR-CU-04 | Customer search returns minimal fields for booking-only roles; it is rate-limited and audited.                         | P      |

## Roles (`saveCustomRole`, prototype RBAC doc)

| ID       | Rule                                                                                 | Status |
| -------- | ------------------------------------------------------------------------------------ | ------ |
| BR-RL-01 | Custom role names are ≥ 3 characters and unique per tenant; at least one permission. | O      |
| BR-RL-02 | High-privilege permissions require the full workspace view (not mobile mode).        | O      |
| BR-RL-03 | A role assigned to users cannot be archived until they are reassigned.               | O      |
| BR-RL-04 | System roles are protected (cannot be edited/deleted by tenants).                    | O/P    |
| BR-RL-05 | A user cannot grant permissions they do not hold (no privilege escalation).          | P      |
| BR-RL-06 | View mode (mobile/full) is presentation only; it never changes permissions.          | O      |

## Identity, users and invitations (new)

| ID       | Rule                                                                                                                                                                 | Status                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| BR-ID-01 | Registration is **invitation-only**; there is no public sign-up for staff or business owners.                                                                        | P (recommended by brief) |
| BR-ID-02 | Only users with `user.invite` in a tenant can invite to that tenant, and only into roles they are allowed to delegate.                                               | P                        |
| BR-ID-03 | At most one _pending_ invitation per (tenant, email).                                                                                                                | P                        |
| BR-ID-04 | Invitations expire after 7 days (configurable); the Supabase link expiry is shorter (see AUTHENTICATION). Expired or revoked invitations cannot create a membership. | P                        |
| BR-ID-05 | Each tenant must keep at least one active Business Admin (last-admin protection).                                                                                    | P                        |
| BR-ID-06 | Suspended and deactivated memberships lose access to that tenant at the next request (database-enforced), not at token expiry.                                       | P                        |
| BR-ID-07 | Platform Admin is a separate platform-level grant, never a tenant role; it requires MFA.                                                                             | P                        |
| BR-ID-08 | Business Admins must use MFA before production go-live.                                                                                                              | P (decision D-07)        |
| BR-ID-09 | Authentication errors never reveal whether an email exists.                                                                                                          | P                        |
| BR-ID-10 | Password policy: minimum 10 characters, leaked-password check if available on the plan; no forced periodic rotation (NIST 800-63B).                                  | P                        |

## Tenancy

| ID       | Rule                                                                                                                 | Status |
| -------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| BR-TN-01 | Business names are unique (case-insensitive).                                                                        | O      |
| BR-TN-02 | Tenant statuses: trial, active, suspended. A suspended tenant's users cannot access tenant data; Platform Admin can. | O/P    |
| BR-TN-03 | Only Platform Admin can create tenants or change plan/status.                                                        | O      |
