# FEAT-014 — Bookings & availability

Status: implementation in progress, not approved for production.

Actors: Business Admin, receptionist, Mobile Booking Agent, provider, manager.

## Acceptance requirements

- Book by selecting an existing customer with shared-phone search, or adding one inline.
- Restrict branch, service, staff and customer identifiers to the same active tenant.
- Calculate occupied time from service duration plus preparation/cleanup buffers.
- Enforce published shifts, weekly roster, approved leave, branch hours and 366-day horizon.
- Reject provider interval overlaps using a database exclusion constraint.
- Atomically allocate required room/equipment resources and obey individual resource capacity.
- Medical daily capacity: base limit plus configured additional patient allowance only when extended shifts are enabled; neither capacity nor shift extension permits concurrent doctor overlap.
- Authorized reception can progress booking states confirmed → checked_in → in_service → completed, with constrained cancellation/no-show.
- Booking-only users cannot browse the appointment/customer directory; all data access is RLS-guarded.
- Every successful write emits an immutable tenant audit event.

## Deferred

Reschedule, waitlists, series, group booking, customer online checkout, WhatsApp (FEAT-017+), paid invoices (FEAT-016), true month/week calendar grid, session packages. No claim of these being implemented.
