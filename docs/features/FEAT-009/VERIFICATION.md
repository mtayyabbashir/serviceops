# FEAT-009: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (project `serviceops_f009`, shifted ports). Not staging verified.

| Command                                                                                      | Result                                                                                 |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / Prettier                                                    | pass                                                                                   |
| `pnpm test`                                                                                  | **95/95** (new `audit.test.ts`: 15)                                                    |
| `pnpm test:db`                                                                               | **235/235**, 8 files (new `080_audit_viewer` = 42; guard allow-list updated)           |
| `E2E_PORT=3200 E2E_DB_URL=… E2E_MAILPIT_URL=… E2E_DOCKER_REUSE_HOST=1 scripts/e2e-docker.sh` | **95 passed**, 5 viewport-specific skips (new `audit.spec.ts`: 6 = 3 × desktop/mobile) |
| Mutation: actor-name RPC without the tenant/membership/permission restriction                | 5 pgTAP tests fail (D-07 names, outsider, other tenant, no audit.view, …)              |
| Mutation: export without the `audit.view` check                                              | 12 pgTAP tests fail (D-07 export, refused without permission / other tenant, …)        |
| Mutation: label for `role.restored` removed                                                  | unit "has a human-readable label for every recorded action" fails                      |

Mutations ran in rolled-back transactions (temporary copies of the test file that redefine the function after `begin;`), or as a temporary source edit that was reverted.

Found during verification and fixed: axe flagged an empty table header (now "Details") and, on mobile, a scrollable dialog body without focusable content (details are now a focusable labelled region). The shared no-access card's moderate heading-order finding (h1 → h3) is checked as serious/critical only, like `shell.spec.ts`. Prototype muted-text contrast is excluded as in the other suites (TD-14).

## After merging `origin/main` (FEAT-008a platform console)

Re-run on the merged tree (`pnpm db:reset`, `pnpm db:types`, rebuild): `pnpm test` **98/98**; `pnpm test:db` **278/278** (10 files); full E2E **102 passed**, 6 viewport-specific skips (one is FEAT-008's mobile skip); lint, typecheck and Prettier pass. The RPC allow-list keeps both FEAT-008 and FEAT-009 entries; FEAT-008's narrowed `audit_events_select` needs no change here (the viewer filters by tenant and the export checks `audit.view`).

## Stage 8: independent review

Pending. To be run by an independent reviewer agent (CLAUDE.md); not done by the implementer.
