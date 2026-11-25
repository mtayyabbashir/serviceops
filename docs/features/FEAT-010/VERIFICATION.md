# FEAT-010: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (own project `serviceops_f010`), after merging `origin/main` (FEAT-008a). Not staging verified.

| Command                                                                                      | Result                                                                                                        |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `prettier --check .`                                        | pass                                                                                                          |
| `pnpm test`                                                                                  | **105/105** (13 files; new `settings-schema.test.ts`; catalogue sync now reads every catalogue block)         |
| `pnpm test:db`                                                                               | **295/295** (10 files; new `080_settings_branches` = 59; 000/010/020/060 updated for the new rules)           |
| `E2E_PORT=3300 E2E_DB_URL=… E2E_MAILPIT_URL=… E2E_DOCKER_REUSE_HOST=1 scripts/e2e-docker.sh` | **112 passed, 6 skipped** (existing viewport-specific skips); new `settings-branches.spec.ts` = 16 (8 × 2)    |
| Mutation A: `branch.manage` from any scope counts (`holds_org_permission`)                   | 1 test fails (D10-3 branch-scoped role)                                                                       |
| Mutation B: settings validation disabled (`tenant_settings_error` → null)                    | 9 tests fail (unknown key, hours, time format, slot, BR-WF-04, string/decimal numbers, deposit, plus cascade) |
| Mutation C: case-insensitive branch-name index dropped                                       | 1 test fails (AC-010-12)                                                                                      |

Mutations ran in rolled-back transactions (`begin; <mutation>; <080 file>`) via `psql` in the local DB container; the unmutated file passes 59/59 the same way.

Found during verification: axe flagged a heading-level jump on the settings page (h1 → h3), fixed with a visually hidden h2 (same pattern as the roles page); duplicate error text (form banner and field) replaced by "Check the highlighted fields."; the settings audit-count assertion was scoped to the test tenants. A first full E2E run failed widely because a stale local `next start` (from manual screenshots, without the E2E login-limit override) was holding port 3300; after stopping it and resetting the DB the full suite passed.

Manual check: screenshots of the settings page, branches page and branch editor compared with `docs/baseline/screenshots/desktop-business_admin-settings.png` and the prototype markup: same layout and classes.

## Stage 8

Pending: independent reviewer (no reviewer subagent was available to this engineer). Points worth attention:

- D10-5 revokes direct branch writes that FEAT-002 allowed; earlier tests were changed accordingly.
- D10-9 keeps branches and settings readable by all active members (scope applies on the page, not in RLS).
- `my_branch_scope(tenant, permission)` accepts any permission text (answers only for `auth.uid()`).
- Settings JSON from the client is passed to the RPC after strict Zod parsing; the DB re-validates independently.
