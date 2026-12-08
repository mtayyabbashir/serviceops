# FEAT-014 — Verification

## Review hardening (2026-12-08, local)

Branch `feat/FEAT-014-booking-hardening`, after `supabase db reset --local`.

| Check        | Command                                                                        | Result                                                                                       |
| ------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| pgTAP (all)  | `pnpm test:db`                                                                 | PASS: 46 files, 1050 assertions (`380_booking_hardening`: 25)                                |
| Concurrency  | `SERVICEOPS_DISPOSABLE_DB=1 CI=true node scripts/test-release-concurrency.mjs` | PASS (fresh database)                                                                        |
| Unit         | `pnpm test`                                                                    | 501/501                                                                                      |
| Types / lint | `pnpm typecheck`, `pnpm lint`, `pnpm db:types`                                 | clean; 0 errors (2 pre-existing warnings); types regenerated for `reschedule_appointment`    |
| E2E (new)    | `playwright test tests/e2e/bookings.spec.ts --trace off`                       | 4 passed (desktop + mobile): move to another provider/time; no-show confirmation and restore |

`380_booking_hardening` covers: reschedule (time, duration kept, version, resource re-allocation, invoice kept, stale version, overlap, roster, reassign, past start, audit), check-in only today, no-show only after start, undo check-in, restore no-show with invoice reopened, cancel without `appointment.cancel`, reschedule without `appointment.update`, staff "online" channel refused, provider booking a colleague refused and booking themselves allowed.

Existing tests adjusted for the new time guards (they checked in or marked no-show on future bookings): `200_package_behavior`, `320_industry_behavior`, `350_pilot_finance_policies`; `000_security_guards` lists the new reviewed RPC.
