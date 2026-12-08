# FEAT-012: Status

| Field      | Value                                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage      | 8 complete: independent review findings fixed (M1, m1–m7, nits)                                                                                          |
| Readiness  | Code implemented, locally verified (not staging verified)                                                                                                |
| Branch     | `feat/FEAT-012-staff-rosters`                                                                                                                            |
| Migrations | `20261125191114_feat012_staff_rosters_leave.sql`, `20261125224041_feat012_review_hardening.sql`, `20261208000000_d16b_roster_booking_guard.sql` (D-16 b) |

## D-16 (b) booking guard (2026-12-08)

Leave approval (and date changes to approved leave), weekly hours, date-specific rosters, deactivating a profile, removing a branch from a person and suspending a branch are refused when they would leave an upcoming booking (confirmed, checked in or in service, not yet ended) outside the person's working time. The error lists up to 10 booking times (Karachi time) and the total; staff cancel the bookings or rebook them with another team member first.

- **How it works:** a deferred constraint trigger on the roster tables checks every write path at commit, once per person. It uses the booking flow's own test: the occupied interval must fit a working window at the booking's branch. The detail carries times only, because a roster manager may not be allowed to see appointments.
- **Races:** roster changes take a per-person advisory lock; new or moved bookings take it shared and are re-tested against the committed roster at commit (`outside_staff_roster`), so a booking and a roster change cannot both commit.
- **Existing data:** bookings that were already outside working time never block an unrelated change.
- **Evidence:** pgTAP `370_roster_booking_guard` (17 assertions), unit tests for the message, and a PostgREST check that the commit-time error reaches supabase-js with its detail (VERIFICATION).
- **Review:** independent reviewer subagent (Stage 8). Findings 1-6 fixed; 7 (a conflict committed by another transaction mid-edit is reported against this edit) accepted and documented in the migration; 8 verified.
- **Not covered:** changing branch opening hours is not checked against bookings (opening hours do not limit staff windows). There is no staff-side reassign/reschedule yet (KI-05).

## Known limitations / deferred

- Medical extended shifts and patient capacity (BR-WF-02/04) wait for business settings integration (D12-8).
- Part-day leave (D12-5); split shifts are stored but edited one per day per branch in the UI (D12-9).
- Structured service–staff skills are linked in FEAT-014 (D12-6).
- Weekly hours have no optimistic version (last write wins per person × branch week).
- Changing branch opening hours (FEAT-010) does not re-validate existing shifts; FEAT-014 must intersect working windows with branch hours.
- Refused attempts are not audited and don't consume the rate limit (the refusal rolls back).
- Residual: a manager could create a second unlinked profile for themselves; another approver must still decide its leave (audit oversight, SECURITY_REVIEW).
- `docs/TRACEABILITY.md` on `main` contains the table twice (pre-existing); FEAT-012 added one row only.
