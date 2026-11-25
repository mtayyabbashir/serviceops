# FEAT-011: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (project `serviceops_f011`, ports +4000, app on 3500). Not staging verified.

| Command                                                                                                  | Result                                                                                             |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `prettier --check .`                                                    | pass                                                                                               |
| `pnpm test`                                                                                              | **100/100** (new `catalog.test.ts`: 17)                                                            |
| `pnpm db:reset` then `pnpm test:db`                                                                      | **298/298** (new `080_services_resources`: 62; `000` RPC allow-list updated)                       |
| `E2E_PORT=3500 E2E_DB_URL=… E2E_MAILPIT_URL=… E2E_DOCKER_REUSE_HOST=1 bash scripts/e2e-docker.sh` (full) | **110 passed, 6 skipped** (viewport-specific skips in existing specs); new `catalog.spec.ts` 14/14 |
| Mutation 1: `resources_select` without the branch condition (rolled-back psql run of 080)                | 2 tests fail (manager / receptionist see other branch's resources)                                 |
| Mutation 2: `can_manage_catalog_branch` ignores branch scope                                             | 8 tests fail (D11-3 and AC-011-07), then the run aborts                                            |
| Mutation 3: `services_select` without the tenant condition                                               | 2 tests fail (cross-tenant and non-member reads)                                                   |

Note: dropping only the restrictive `services_mfa_satisfied` policy is not detected by 080, because the permissive policy's helper (`active_tenant_ids`) already requires `mfa_satisfied()`; the restrictive policy is defence in depth.

Found during verification: resource-type names given in different cases were stored with the later spelling (fixed: first spelling wins); a booking-only agent holds `appointment.view` and can therefore read the price list (accepted under D11-1; the E2E no-access case uses a service provider).

## Stage 8

Independent review **pending**: no reviewer subagent was available to the implementing agent. Self-review notes are in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).
