# FEAT-013: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (CLI, Docker), after merging `origin/main` (FEAT-007, FEAT-009, FEAT-010). Not staging verified. Stage 8 independent review done; findings fixed in `20261125224100_feat013_review_hardening.sql` and re-verified (below).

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

## Stage 8: independent security review

Reviewer: a separate reviewer subagent. **1 blocker, 2 majors, 6 minors, nits**, all fixed.

| #    | Severity | Finding                                                                                                                                                                         | Disposition                                                                                                                                                                                |
| ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1   | Blocker  | Minimal search let booking-only roles rebuild full numbers: the 4-digit minimum counted `0092`/`+92` digits, and prefix search plus last-4 masks revealed every digit           | Fixed: phone search needs the complete number (exact match); masks show only the first four digits (`0300 *******`). pgTAP: `0092`, `+9230`, `00923`, 9-digit prefix, mask shape           |
| M1   | Major    | Export silently cut at PostgREST `max_rows` (1000) while the audit counted all rows                                                                                             | Fixed: `export_customers` returns one jsonb `{rows, truncated}`. pgTAP exports 1,501 rows                                                                                                  |
| M2   | Major    | `create_customer` without confirmation was an unaudited lookup returning names and status (incl. archived) to booking-only roles                                                | Fixed: active matches only, no status, without `customer.view`; every duplicate answer audited as `customer.create_matched` (outcome, count); probes count against the search limit. pgTAP |
| m1   | Minor    | Zero-width/bidi characters bypassed the same-name rule                                                                                                                          | Fixed: refused in names/tags (Zod + SQL check; ZWNJ/ZWJ allowed)                                                                                                                           |
| m2   | Minor    | `92…` vs `+92…` inconsistent; 9-digit mobiles accepted; Arabic-Indic digits refused                                                                                             | Fixed in SQL and TS (mobiles `^3\d{9}$`)                                                                                                                                                   |
| m3   | Minor    | Concurrent creates on one new number                                                                                                                                            | Fixed: `pg_advisory_xact_lock` per business + number in create and update                                                                                                                  |
| m4   | Minor    | Refused searches not audited                                                                                                                                                    | Fixed: `access.customer_search.denied`, throttled (20/hour per user)                                                                                                                       |
| m5   | Minor    | Vacuous export phone assertion                                                                                                                                                  | Fixed: exact `+923001110001`                                                                                                                                                               |
| m6   | Minor    | Picker race; incomplete combobox keyboard pattern                                                                                                                               | Fixed: stale responses ignored, results cleared on change, 500 ms debounce, arrows/Enter/Escape, `aria-activedescendant`, `aria-selected` (E2E selects with the keyboard)                  |
| Nits | —        | CSV leading Unicode spaces / full-width signs; notes control characters; notes sent with the list; inactive preferred branch; erasure vs backups; seed numbers; non-+92 numbers | Fixed: CSV rule, notes checks in both layers, notes loaded on demand, a new preferred branch must be active, DATABASE.md §8 note, STATUS note, explicit refusal tested                     |

Re-verification after the fixes: lint, typecheck, prettier pass; `pnpm test` **259/259**; `pnpm test:db` **558/558** (`130_customers` = 98); full E2E **134 passed, 12 skipped, 0 failed**.
