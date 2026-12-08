# FEAT-014 — Status

| Field      | Value                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage      | 8 (independent review done, findings fixed) on `feat/FEAT-014-booking-hardening`; base booking code is on `main` since the 2026-12-08 pilot release |
| Staging    | Base booking code deployed 2026-12-08; review-hardening migration `20261208010000` applied after merge                                              |
| Production | Not released                                                                                                                                        |

## Scope delivered

- Staff booking (`create_appointment`): atomic under a tenant-day lock; checks opening hours, roster and approved leave, provider overlaps, room/equipment capacity and the medical daily limit.
- Status changes (`change_appointment_status`): confirmed → checked in → in service → completed, cancel, no-show. Check-in only on the booking's local day; no-show only after the start; cancelling needs `appointment.cancel`; a check-in can be undone and a no-show restored the same day (the slot is re-reserved and its invoice reopened).
- Staff reschedule / reassign (`reschedule_appointment`, `appointment.update`): moves a confirmed booking to another time and/or provider at the same branch, keeping its id, invoice and history, with the same checks as booking.
- Front desk, appointments and calendar lists: a date window in the branch time zone with day/week navigation (no more "latest 250 rows" cut-off), confirmation before cancel / no-show, loading and error states.
- Payments against the appointment invoice (FEAT-016) are wired into the same screen.

## Independent review (Stage 8, 2026-12-08)

Independent reviewer subagent. H1 (no staff reschedule), H2 (cancel permission unused), H3 (today's bookings cut off), M1 (status time guards, confirmation, undo), M4 (docs), M5 (tests, partly), L1 (time zone), L3 (staff "online" channel), L4 (loading/error), L5 (providers booking colleagues), L6 (status rate limit): fixed. Open, recorded in `docs/KNOWN_ISSUES.md`: M2 (cancelling a paid booking: no refund path yet), M3 (no availability grid / day view per provider), L2 (bookings cannot end exactly at midnight).

Evidence: [VERIFICATION.md](VERIFICATION.md).
