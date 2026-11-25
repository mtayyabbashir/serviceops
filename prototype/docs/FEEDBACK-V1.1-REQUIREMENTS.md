# ServiceOps Enterprise v1.1 — Product Feedback and Acceptance Criteria

**Date:** 25 November 2026  
**Status:** Frontend prototype changes implemented, backend implementation pending  
**Scope:** Preserve original product architecture and role-specific workspaces.

## 1. Customer lookup and inline creation (APPT-CUST-01)

**Requirement:** Replace the New Booking customer dropdown with searchable phone number and name input. Show every record that shares the searched number, not just the first match. Allow selecting any match, and provide an in-dialog **Add New Customer** option that preserves the in-progress appointment form.

**Acceptance checks:**
- Enter a phone number shared by three existing profiles; all three appear independently.
- Search by partial name or phone number; matching records appear.
- Select one record; its unique ID is associated with the appointment.
- Open inline customer creation, provide details and save; the new customer is selected automatically, the dialog stays open, and previously entered booking fields are retained.
- A duplicate shared family phone number is not rejected merely because the phone number appears elsewhere; each person remains a separate customer entity.

## 2. Employee roster, shifts and resource availability (APPT-SCHED-01)

**Requirement:** Manage regular shifts and date-specific rosters, breaks, leave, resource availability and booking collisions. Availability is checked while the appointment form is being completed and at final submission. A provider and every required physical resource must be free for the full appointment interval.

**Acceptance checks:**
- A provider's existing overlapping appointment blocks a new booking.
- An existing reservation of a room, machine or sports court blocks a concurrent reservation for that resource.
- Approved leave, break periods, outside-of-shift periods, insufficient service duration, or unavailable resources produce clear messages.
- A published date-specific roster overrides the regular shift for that date.
- Availability re-evaluates after changing date, time, service, provider or resource.

**Backend note:** Final booking decisions require transaction-safe, server-side locking or constraint enforcement; frontend checks alone cannot guarantee consistency with multiple operators.

## 3. Front desk payments and invoice balances (FRONTDESK-PAY-01)

**Requirement:** Add **Record Payment** to each eligible appointment in Front Desk. Authorized employees can record full or partial payment at walk-in, before service, during service, or after completion. Update appointment invoice and running payment history.

**Acceptance checks:**
- Record a partial payment against an upcoming appointment; show amount paid and amount due.
- Record a second payment that settles the invoice; amount due becomes zero.
- Payment method, amount, date and source appointment are retained.
- Reject non-positive amounts and overpayment; preserve previous receipts.
- Business billing and appointment screens calculate consistent invoice state.

**Backend note:** Payment processing, receipts, reconciliation and refunds require audited server ledgers and integration with the organization's payment provider.

## 4. Configurable WhatsApp appointment confirmation (MSG-WA-01)

**Requirement:** On confirmed booking, queue a WhatsApp confirmation using the active business template. Business Admin can enable/disable sending and edit the template. Placeholder tokens include customer name, business name, service, date, time, location and booking reference.

**Acceptance checks:**
- After successful confirmation, a message-log entry contains rendered appointment details.
- Template changes are applied to subsequent confirmations, not retroactively to old logs.
- When confirmations are disabled, no confirmation log is queued.
- Delivery state is clearly labelled as simulated and no real WhatsApp send is implied.

**Backend note:** Production delivery needs approved WhatsApp Business Platform connection, consent, template approval, retry policies, delivery webhooks and auditing.

## 5. Medical-only extended shifts and patient overflow (MED-CAP-01)

**Requirement:** For medical businesses, provide configurable normal daily patient capacity and authorized additional patient capacity, e.g., ten normally plus five extra. Permit date-specific extended shift periods for medical providers. Non-medical businesses should not see medical-only settings.

**Acceptance checks:**
- Enable healthcare extension and enter normal = 10 and additional = 5.
- Authorized extra capacity increases the daily allowance to 15 but does not permit overlapping occupied doctor/room times.
- An additional booking beyond the configured allowance fails with an explanatory message.
- Published extended shift is evaluated when checking whether a practitioner is working at the requested time.
- Non-medical tenants retain their normal resource-capacity model and do not see medical-specific settings.

## 6. Release and security constraints

These changes are implemented in the **local interactive frontend**, not a live platform. Roles, payments, messages, availability, tenant data and invoices are demo-only simulations. Do not input actual customer/patient/payment credentials. Backend development must introduce authenticated scoped authorization, atomic reservation logic, private tenant data, a consistent financial ledger, notification delivery, monitoring and incident response.
