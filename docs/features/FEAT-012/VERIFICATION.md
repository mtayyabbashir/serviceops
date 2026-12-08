# FEAT-012: Verification (local, 2026-11-25)

Local stack `serviceops_f012` (ports +6000), app on 3700, after merging `origin/main` (FEAT-006, FEAT-007, FEAT-009, FEAT-010, FEAT-011) and applying the Stage 8 fixes.

| Command                                        | Result                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm lint`                                    | clean                                                                                           |
| `pnpm typecheck`                               | clean                                                                                           |
| `pnpm test`                                    | 20 files, 313 tests passed (FEAT-012: staff-availability 29 incl. 2 SQL-parity, staff-schema 7) |
| `pnpm test:db`                                 | 19 files, 773 assertions passed (FEAT-012: `090_staff_rosters_leave` 109)                       |
| E2E `roster.spec.ts` (desktop + mobile)        | 8 passed                                                                                        |
| Full E2E (`scripts/e2e-docker.sh`, reuse host) | 158 passed, 12 skipped, 0 failed (7.5 min)                                                      |

Skipped (by the specs themselves, project-specific): 4 mobile-menu tests on desktop, 6 email-platform tests and 1 platform suspend test on mobile, 1 desktop-sidebar test on mobile. Local-only setup needed for parallel stacks: `MAILPIT_URL=http://127.0.0.1:60324` in `.env.local` (the app's Mailpit provider defaults to 54324), and `E2E_PORT`/`E2E_DB_URL`/`E2E_MAILPIT_URL` for the runner.

Merge note: FEAT-006's `095_invitations_hardening` MN-2 assertion used `array_agg(... order by 1)` (orders by a constant) and failed intermittently after a fresh reset; fixed to order by the value.

## Mutation check (pgTAP 090)

Run in one psql session inside a transaction that the test's own `rollback` undoes (script in the session scratchpad):

1. `private.can_manage_staff` weakened from "every branch of the person" to "any branch" → tests 22 (_a branch manager cannot edit a person who also works at another branch_) and 53 (_a date exception for a person shared with another branch needs full scope_) **fail**.
2. `private.my_staff_ids` emptied (own-leave guard and self-service gone) → the provider's own leave request is refused and the suite **aborts** at the first self-service step.

Afterwards the function bodies were checked to be the migration's originals.

## Manual

Screenshots of the roster page (desktop and mobile) and the edit-hours dialog reviewed against the prototype layout; no regressions spotted.

## Stage 8 independent review (reviewer subagent)

| ID  | Finding                                                                                         | Fix                                                                                                                                            | Evidence                    |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| M1  | Manager approves own leave via unlink → decide → relink                                         | `member_self_link`, `member_change_has_leave`, decide refuses `requested_by = caller`, membership ids in audit metadata                        | pgTAP 090 "M1" (4 cases)    |
| m1  | One rate-limit key for request/decide/cancel                                                    | `leave.request` 30/h, `leave.decide` 120/h, `leave.cancel` 120/h                                                                               | migration                   |
| m2  | TS merges touching windows, SQL did not                                                         | SQL merges touching/overlapping windows per branch (gaps-and-islands)                                                                          | pgTAP + unit "parity" cases |
| m3  | Cancel wiped `decided_at`                                                                       | constraint relaxed; cancel keeps the decision record                                                                                           | pgTAP 090 "m3"              |
| m4  | Removing a branch deleted past date exceptions                                                  | exceptions reference the branch directly; only future ones are deleted                                                                         | pgTAP 090 "m4" (2 cases)    |
| m5  | Decisions on past leave / inactive staff                                                        | `leave_in_past`, `staff_inactive`                                                                                                              | pgTAP 090 "m5" (2 cases)    |
| m6  | Rate-limit disclosure                                                                           | SECURITY_REVIEW states refused calls don't consume the limit                                                                                   | docs                        |
| m7  | Relinking exposed earlier leave reasons                                                         | relinking refused while the profile has leave history                                                                                          | pgTAP 090 "m7"              |
| nit | Time zones, 24:00, no-op saves, inactive week, suspended branch, 500 rows, Approve confirmation | "today" from `tenants.time_zone`; 23:59 limit in DB; no-op skips version/audit; `staff_inactive`; documented; truncation notes; Approve dialog | pgTAP, E2E roster           |

## D-16 (b) booking guard (2026-12-08, local)

Run on branch `feat/d16b-roster-booking-guard` after `supabase db reset --local`.

| Check                                    | Command / method                                                                            | Result                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| pgTAP (all)                              | `pnpm test:db`                                                                              | PASS: 46 files, 1042 assertions (`370_roster_booking_guard`: 17)                                                |
| Unit                                     | `pnpm test`                                                                                 | 500/500                                                                                                         |
| Lint / types                             | `pnpm lint`, `pnpm typecheck`, `pnpm db:types`                                              | 0 errors (2 pre-existing warnings), clean, no type drift                                                        |
| Race: booking commits first              | two `psql` sessions; booking holds its transaction 3 s while the person's hours are deleted | roster change waits, then `booking_conflict`                                                                    |
| Race: roster change commits first        | two `psql` sessions; hours deleted and held 3 s while a booking is inserted                 | booking waits, then `outside_staff_roster`; no booking stored                                                   |
| PostgREST path (review finding 8)        | supabase-js as the e2e owner calls `save_staff_week` that would strand a committed booking  | `code P0001`, `message booking_conflict`, `details` = JSON with `count` and `starts_at`/`ends_at` only          |
| E2E (full, on this container's Chromium) | `playwright test --trace off` (run before the review fixes)                                 | 212 passed, 17 skipped, 3 failed: visual snapshots only (2% pixel diff; baselines are from the CI Docker image) |
