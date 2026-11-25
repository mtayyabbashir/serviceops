# Testing Strategy & Evidence

Rule: a test counts as _passed_ only if it was executed and the command and output are recorded here or in a feature `VERIFICATION.md`. Skipped tests are listed with the reason.

## 1. Strategy

| Level             | Tool                                                                                | Scope                                                                                                                                                                    | Target                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Unit              | Vitest                                                                              | Domain services, Zod schemas, permission evaluation, availability engine, status machines, email rendering, safe-redirect helper                                         | ≥ 80 % lines on `src/modules/**/service.ts`; 100 % of business-rule branches listed in BUSINESS_RULES |
| Database          | pgTAP (`supabase test db`)                                                          | Constraints, RLS for every table × command × persona, RPC behaviour, tenant isolation, last-admin, delegation, append-only audit                                         | Every exposed table has allow **and** deny tests                                                      |
| Integration       | Vitest + local Supabase                                                             | Server Actions against the real local stack; email via FakeProvider; webhook signature verification                                                                      | Critical flows                                                                                        |
| E2E               | Playwright                                                                          | Login/logout, recovery (Mailpit), invite → accept → set password, existing-user join, role-based navigation, unauthorized route access, suspension, mobile quick booking | Desktop + 390 px mobile                                                                               |
| Visual regression | Playwright screenshots vs `docs/baseline/screenshots`                               | Ported screens keep the prototype's look                                                                                                                                 | Per-screen threshold, reviewed diffs                                                                  |
| Accessibility     | `@axe-core/playwright`                                                              | New auth/user screens, then ported screens                                                                                                                               | No serious/critical violations                                                                        |
| Security          | Gitleaks, CodeQL, `pnpm audit`, pgTAP cross-tenant suite, manual review per feature | —                                                                                                                                                                        | No high/critical open                                                                                 |
| Concurrency       | Parallel RPC tests                                                                  | Double booking, overpayment, last package session, duplicate invitation                                                                                                  | Exactly one winner                                                                                    |

### Mandatory auth/invitation security cases

Invalid password rejected · unauthenticated access to `/app/*` redirected and Data API returns no rows · expired session handled · expired, revoked and used invitations cannot create memberships · non-inviter cannot invite (UI hidden **and** RPC denied **and** direct Data API insert denied) · self-elevation via role assignment denied · role cannot be altered via URL/form tampering · suspended/deactivated user loses data access on the next request · cross-tenant reads/writes denied for every table · unsafe `next` redirects rejected · no test sends real email (FakeProvider/Mailpit; `EMAIL_ALLOWED_RECIPIENTS` enforced).

## 2. Baseline evidence (Phase 0, 2026-11-25)

| Command                                               | Result                                                                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `node prototype/tests/smoke.test.cjs`                 | **PASS**: "76 role/page combinations, 227 features, 97 processes, 55 rules, 12 industry packs, seven demo personas"                    |
| `node prototype/tests/enhancements.test.cjs`          | **PASS**: "28 enhanced workflow checks"                                                                                                |
| `node --check prototype/assets/app.js` / `catalog.js` | **PASS** (syntax)                                                                                                                      |
| `python3 prototype/tests/browser-workflows.py`        | **NOT RUN**: Python Playwright isn't installed in the audit environment; the script also hard-codes `/usr/bin/chromium`                |
| `python3 prototype/tests/roles-mobile.test.py`        | **NOT RUN**: same reason                                                                                                               |
| `node scripts/capture-baseline.mjs`                   | **PASS**: 27 screenshots (20 desktop 1440×900, 7 mobile 390×844), 0 page errors; manifest in `docs/baseline/screenshots/manifest.json` |

## 3. Wave 0 evidence (FEAT-001, 2026-11-25)

Unit 24/24, pgTAP 13/13, E2E 17 passed / 5 viewport-specific skips in the Playwright image, prototype parity sidebar 0.084 % / top bar 0 %, Gitleaks clean, `pnpm audit` clean. Full commands and the review disposition are in [features/FEAT-001/VERIFICATION.md](features/FEAT-001/VERIFICATION.md).

How to run: `pnpm check`, `pnpm test:db`, `pnpm test:e2e:docker` (snapshots must be generated in the Playwright image), `pnpm baseline:compare`.
