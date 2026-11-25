# FEAT-012: Verification (local, 2026-11-25)

Local stack `serviceops_f012` (ports +6000), app on 3700, after merging `origin/main` (FEAT-007, FEAT-009, FEAT-010).

| Command                                        | Result                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm lint`                                    | clean                                                                        |
| `pnpm typecheck`                               | clean                                                                        |
| `pnpm test`                                    | 18 files, 255 tests passed (FEAT-012: staff-availability 27, staff-schema 8) |
| `pnpm test:db`                                 | 15 files, 551 assertions passed (FEAT-012: `090_staff_rosters_leave` 91)     |
| E2E `roster.spec.ts` (desktop + mobile)        | 8 passed                                                                     |
| Full E2E (`scripts/e2e-docker.sh`, reuse host) | 132 passed, 12 skipped, 0 failed (7.6 min)                                   |

Skipped (by the specs themselves, project-specific): 4 mobile-menu tests on desktop, 6 email-platform tests and 1 platform suspend test on mobile, 1 desktop-sidebar test on mobile. Local-only setup needed for parallel stacks: `MAILPIT_URL=http://127.0.0.1:60324` in `.env.local` (the app's Mailpit provider defaults to 54324), and `E2E_PORT`/`E2E_DB_URL`/`E2E_MAILPIT_URL` for the runner.

## Mutation check (pgTAP 090)

Run in one psql session inside a transaction that the test's own `rollback` undoes (script in the session scratchpad):

1. `private.can_manage_staff` weakened from "every branch of the person" to "any branch" → tests 22 (_a branch manager cannot edit a person who also works at another branch_) and 53 (_a date exception for a person shared with another branch needs full scope_) **fail**.
2. `private.my_staff_ids` emptied (own-leave guard and self-service gone) → the provider's own leave request is refused and the suite **aborts** at the first self-service step.

Afterwards the function bodies were checked to be the migration's originals.

## Manual

Screenshots of the roster page (desktop and mobile) and the edit-hours dialog reviewed against the prototype layout; no regressions spotted.
