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

## Stage 8: independent review

Reviewed by an independent reviewer subagent (given the code and specs, not my conclusions). **No blockers, no majors** as reported; finding 1 was treated as major. Fixes are in the forward migration `20261125190827_feat010_review_hardening.sql` plus app and test changes.

| #    | Finding                                                                                                                                              | Disposition                                                                                                                                                                                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `service_role` cannot write `tenants`: the CHECK helper was not executable                                                                           | Fixed: execute granted on the pure helpers to `service_role` and `authenticated`; pgTAP 085 (insert, update, constraint still applies)                                                                                                                                                                                           |
| 2    | `30.0` / `12.000` accepted and stored, later `::int` casts fail                                                                                      | Fixed: integers only; existing values normalised; tests for `30.0`, `20.0`, `12.000`. `1e1` is normalised to `10` by jsonb itself (tested)                                                                                                                                                                                       |
| 3    | DB accepted bidi/zero-width characters in addresses; Zod pattern written with literal invisible characters                                           | Fixed: `has_hidden_chars` in both RPCs and as table CHECKs; Zod pattern rewritten with `\u` escapes; pgTAP + unit tests                                                                                                                                                                                                          |
| 4    | DB rate limit counts successful saves only                                                                                                           | Documented (D10-11, TSD, comments in the functions); attempts are counted by the server action. Validation already runs before the lock                                                                                                                                                                                          |
| 5    | Names like "ServiceOps Support" could impersonate the platform                                                                                       | Fixed (D10-13): reserved in SQL and Zod; Unicode look-alikes recorded as residual risk                                                                                                                                                                                                                                           |
| Nits | `FOR UPDATE` locks; note on dropped keys; no-op branch save bumped the version; read-only messages; `aria-label` on cards; 020/060 intent; E2E setup | Fixed: `FOR NO KEY UPDATE`; note in hardening migration + TSD; no-op save keeps version and writes no audit (pgTAP); specific messages for aal1 and branch-scoped `branch.manage` (who now also see their branch); card `aria-label` removed; global setup reactivates Model Town by tenant + name and restores Elmwood settings |

Intent changes in earlier tests (recorded at the reviewer's request): `020` m1 used to prove that business fields of a branch stay **directly** editable; it now proves direct edits are refused (writes only through `save_branch`, D10-5), with the positive case in `080`. `060` m8 used a fixed count of 45 permissions; it now compares with the catalogue size, so it still proves "every catalogue permission" after `branch.view` was added.

### After the fixes

| Command                                                                                  | Result                                                    |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm lint` / `typecheck` / `prettier --check .`                                         | pass                                                      |
| `pnpm test`                                                                              | **106/106**                                               |
| `pnpm test:db`                                                                           | **311/311** (11 files; new `085_settings_hardening` = 16) |
| Full E2E (same command as above)                                                         | **112 passed, 6 skipped**                                 |
| Mutation D: helper execute revoked from `service_role` + hidden-character check weakened | R1 and R3 tests fail (5 `not ok`, incl. one cascade)      |

Re-run after merging `origin/main` again (FEAT-007 email platform): `pnpm test` **161/161**; `pnpm test:db` **409/409** (13 files); full E2E **118 passed, 12 skipped** (skips are existing viewport/environment skips). A first post-merge E2E run had 2 FEAT-007 email failures because the app used the default Mailpit port instead of this stack's; `scripts/write-local-env.mjs` now writes `MAILPIT_URL` from `supabase status`, after which the suite passed.

Final re-run after merging `origin/main` again (FEAT-009 audit viewer; its label test required labels for the FEAT-010 audit actions, now added in `src/modules/audit/labels.ts`): `pnpm lint`/`typecheck`/Prettier pass; `pnpm test` **221/221**; `pnpm test:db` **460/460** (14 files); full E2E **124 passed, 12 skipped**.
