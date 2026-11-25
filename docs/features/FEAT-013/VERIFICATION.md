# FEAT-013: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (CLI, Docker), after merging `origin/main` (FEAT-007, FEAT-009, FEAT-010). Not staging verified. The independent Stage 8 review is pending.

| Command                                                                                                        | Result                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `prettier --check .`                                                          | pass                                                                                                                                                                                           |
| `pnpm test`                                                                                                    | **254/254** (new `customers.test.ts`: 33; audit-label test covers the customer actions)                                                                                                        |
| `pnpm test:db`                                                                                                 | **543/543** across 15 files (new `130_customers` = 83; reviewed-RPC guard list extended with the six customer RPCs)                                                                            |
| `E2E_DOCKER_REUSE_HOST=1 E2E_PORT=3600 E2E_DB_URL=… E2E_MAILPIT_URL=… scripts/e2e-docker.sh` (whole suite)     | **134 passed, 12 skipped, 0 failed** (new `customers.spec.ts`: 10 = 5 tests × desktop/mobile). The skips are the existing one-project or one-viewport tests in `email`, `platform` and `shell` |
| Mutation A (rolled-back psql run): the `customers_select` policy also admits `customer.search_minimal` holders | 2 tests fail ("Mobile Booking Agent reads no customer rows", "Service Provider has no customer.view")                                                                                          |
| Mutation B (rolled-back psql run): the aal2 check removed from `anonymise_customer`                            | The aal2 test fails ("Business Admin needs an aal2 session to erase")                                                                                                                          |

Found and fixed during verification:

- `text[] || 'literal'` was parsed as an array literal in `update_customer`; it now uses `array_append`.
- axe flagged a heading-level jump on Customer lookup; a visually hidden h2 fixes it.
- An E2E test read the page during a search navigation and saw no `<title>`; the tests now wait for the URL.
- With a non-default Mailpit port, the FEAT-007 email tests failed until `write-local-env.mjs` started writing the local stack's `MAILPIT_URL`.
- Audit viewer labels and a Customers category were added for the `customer.*` and `access.customer_*` events (FEAT-009 label test).
- `scripts/e2e-docker.sh` now passes `E2E_PORT`, `E2E_DB_URL`, `E2E_MAILPIT_URL` and `PW_CHROMIUM_PATH` into the container.

Not executed:

- Erasure through the UI in an aal2 session. E2E runs without an enrolled authenticator for the owner, so it only checks that the button is disabled at aal1; pgTAP covers the aal2 path.
- Staging.
