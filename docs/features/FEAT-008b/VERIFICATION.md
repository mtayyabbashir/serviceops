# FEAT-008b: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (project `serviceops_f008b`, shifted ports) and a production build. Not staging verified.

| Command                                                                                            | Result                                                                                                 |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm exec prettier --write .` / `pnpm lint` / `pnpm typecheck`                                    | pass                                                                                                   |
| `pnpm test`                                                                                        | **285/285** (new `onboarding.test.ts`: 8)                                                              |
| `pnpm test:db`                                                                                     | **713/713**, 19 files (new `100_tenant_provisioning`: 49; `000_security_guards` reviewed list updated) |
| `E2E_DOCKER_REUSE_HOST=1 scripts/e2e-docker.sh tests/e2e/onboarding.spec.ts` (app port 3900)       | 3 passed, 1 skipped (duplicate-name test is desktop-only by design)                                    |
| `E2E_DOCKER_REUSE_HOST=1 scripts/e2e-docker.sh` (whole suite, after `pnpm build`)                  | **153 passed, 13 skipped, 0 failed** (7.4 min); skips are existing viewport-specific/one-project tests |
| Mutation: `private.is_platform_admin()` without the aal2 + factor checks (rolled-back copy of 100) | 3 tests fail (aal1, no factor, "refused calls created nothing")                                        |
| Mutation: `private.is_active_platform_user()` always true (rolled-back copy of 100)                | 2 tests fail (revoked-grant control; the later acceptance then sees a used link)                       |

Found during verification: the resend toast assertion used `toBeVisible()` on the zero-size toast container; changed to `toContainText` as in the other specs. In pgTAP, two invitations created in one transaction share `created_at`; the test orders by status.

## Stage 8

Not done by an independent reviewer in this run (no reviewer subagent was available to this engineer); see SECURITY_REVIEW.md for the self-review and the points to check.
