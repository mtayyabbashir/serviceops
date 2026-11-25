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

Reviewer: a separate reviewer agent (not the implementer). **No blockers; tenant isolation holds.** SQL fixes are in the forward migration `20261125185429_feat009_review_hardening.sql`.

| #    | Severity | Finding                                                                                                                          | Disposition                                                                                                                                                                                                                                         |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1   | Major    | Masking gaps: camelCase secret keys, objects inside arrays, IPs under other keys, IPv4-mapped IPv6, compressed IPv6              | Fixed: key words normalised (camelCase/case/separators), arrays and objects walked recursively (depth cap), IPs masked under IP-ish keys and inside any value, IPv6 expanded (incl. IPv4-mapped). `audit-review.test.ts` covers every reported case |
| M2   | Major    | Refused exports not throttled (DB refusal rolls back its counter) → `access.audit_export.denied` flooding                        | Fixed: `consumeAttempt('audit:export:attempt:<uid>', 20, 3600)` before the RPC (fails closed); refusals (forbidden and rate-limited) recorded at most 5/hour/person. Unit tests with mocks                                                          |
| m1   | Minor    | Paging can't use `(tenant_id, id desc)` (`order by case …`)                                                                      | Fixed: two `return query` branches ordered `id desc` / `id asc`; EXPLAIN of the query shape: Limit → Index Scan on `audit_events_tenant_id_idx`, no Sort                                                                                            |
| m2   | Minor    | `?from=0000-01-01` passes Zod, Postgres rejects it                                                                               | Fixed: dates outside 2000-01-01…2100-12-31 are ignored (Zod and the date inputs' min/max). Unit + E2E                                                                                                                                               |
| m3   | Minor    | `_` acts as a LIKE wildcard in category prefixes                                                                                 | Fixed: `starts_with()`. pgTAP `rol_.` case; mutation (back to LIKE) fails it                                                                                                                                                                        |
| m4   | Minor    | Docs overstate masking/export controls (holders can read raw rows via the Data API)                                              | Accepted as D9-10 (RLS unchanged); REQUIREMENT D9-4 and SECURITY_REVIEW now call masking and the audited export presentation/accountability controls                                                                                                |
| m5   | Minor    | Formula protection misses leading whitespace/newline and fullwidth forms                                                         | Fixed: `/^[\s\u00a0\u3000\ufeff]*[=+\-@＝＋－＠\t\r]/` gets the apostrophe. Unit tests                                                                                                                                                              |
| m6   | Minor    | Badge shows raw `denied`/`failure` while filters say Refused/Failed                                                              | Fixed: badge text uses the outcome label in the table and dialog                                                                                                                                                                                    |
| Nits | —        | Stale test path in labels.ts; no way back from an empty `?after=` page; raw search text in `audit.exported`; missing pgTAP cases | Fixed: comment; "Back to newest" link (E2E); entry stores `query_length` only (pgTAP); pgTAP for a non-member platform admin vs all three RPCs, export by an MFA-enrolled member at aal1, and the `_` prefix                                        |

### Results after the fixes

| Command                                   | Result                                                 |
| ----------------------------------------- | ------------------------------------------------------ |
| `pnpm lint` / `pnpm typecheck` / Prettier | pass                                                   |
| `pnpm test`                               | **143/143** (14 files; new `audit-review.test.ts`: 45) |
| `pnpm test:db`                            | **287/287** (10 files; `080_audit_viewer` now 51)      |
| Full E2E (port 3200, own stack)           | **102 passed**, 6 viewport-specific skips              |
| Mutation: prefix match back to LIKE       | pgTAP "review m3" fails                                |

Found while verifying: a `'use server'` module may only export async functions; exporting the two limit constants broke `pnpm build` (not caught by typecheck or unit tests). They are now module-private.
