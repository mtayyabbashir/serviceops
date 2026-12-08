# FEAT-014 — Verification

## Review hardening (2026-12-08, local)

Branch `feat/FEAT-014-booking-hardening`, after `supabase db reset --local`.

| Check        | Command                                                                        | Result                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pgTAP (all)  | `pnpm test:db`                                                                 | PASS: 47 files, 1067 assertions after merging `main` with the D-16 (b) roster guard (`380_booking_hardening`: 25)                                                      |
| Concurrency  | `SERVICEOPS_DISPOSABLE_DB=1 CI=true node scripts/test-release-concurrency.mjs` | PASS (fresh database)                                                                                                                                                  |
| Unit         | `pnpm test`                                                                    | 504/504                                                                                                                                                                |
| Types / lint | `pnpm typecheck`, `pnpm lint`, `pnpm db:types`                                 | clean; 0 errors (2 pre-existing warnings); types regenerated for `reschedule_appointment`                                                                              |
| E2E (new)    | `playwright test tests/e2e/bookings.spec.ts --trace off`                       | 4 passed (desktop + mobile), also with the D-16 (b) commit-time booking check: move to another provider/time; no-show confirmation and restore; `roster.spec` 8 passed |

`380_booking_hardening` covers: reschedule (time, duration kept, version, resource re-allocation, invoice kept, stale version, overlap, roster, reassign, past start, audit), check-in only today, no-show only after start, undo check-in, restore no-show with invoice reopened, cancel without `appointment.cancel`, reschedule without `appointment.update`, staff "online" channel refused, provider booking a colleague refused and booking themselves allowed.

Existing tests adjusted for the new time guards (they checked in or marked no-show on future bookings): `200_package_behavior`, `320_industry_behavior`, `350_pilot_finance_policies`; `000_security_guards` lists the new reviewed RPC.

## Free times / availability (KI-07, 2026-12-08, local)

Branch `feat/FEAT-014-availability`, after `supabase db reset --local`.

| Check        | Command                                                  | Result                                                                                                                     |
| ------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| pgTAP (all)  | `pnpm test:db`                                           | PASS: 48 files, 1081 assertions (`400_booking_availability`: 14)                                                           |
| Unit         | `pnpm test`                                              | 505/505                                                                                                                    |
| Types / lint | `pnpm typecheck`, `pnpm lint`, `pnpm db:types`           | clean; types regenerated for `booking_availability`                                                                        |
| E2E          | `playwright test tests/e2e/bookings.spec.ts --trace off` | 6 passed (desktop + mobile), including free times: booked and overlapping times hidden, pick fills the form, booking saved |

`400_booking_availability` covers: anonymous denied; hours, buffer and existing booking; resource capacity across providers; all providers listed; no past times today; past day and unknown service refused; a listed time is accepted by `create_appointment` and then disappears; a provider limited to their own appointments sees only their own times and cannot probe colleagues; a viewer without `appointment.create` and another tenant's user are refused; no audit noise.
