# Project Plan

Overall implementation plan and live status. Feature-level detail lives in `docs/features/FEAT-xxx/PLAN.md` and `STATUS.md`. Roadmap and decisions: [ROADMAP.md](ROADMAP.md).

## Current status

| Field                 | Value                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Phase                 | **Phase 3: implementation. Release stabilization: pilot core hardening (Phase 2)**                                            |
| Last updated          | 2026-12-08                                                                                                                    |
| Current task          | Phase 2 engineering items done (PRs #65–#73); pilot acceptance on staging (docs/PILOT_ACCEPTANCE.md)                          |
| Next recommended task | Pilot acceptance on staging (docs/PILOT_ACCEPTANCE.md), production release plan (needs Product Owner approval and D-08 email) |

## Pilot release 2026-12-08

Deployed to staging (https://serviceops-staging.vercel.app) from `main`: FEAT-005 user management (pilot scope), pilot finance policies (D-16 a), catalog reference counts, D-16 (b) roster/booking guard. Staging migrations applied through the Management API (`docs/DEPLOYMENT.md`), up to `20261208070000` (82 in total).

**Phase 1 (done):** PR #53 (Phase 0), #54, #55, #57, #62 (FEAT-005) merged through release PR #63; #64 (D-16 b) merged. CI green on every merge (quality, db, e2e, gitleaks, CodeQL, audit).

**Phase 2 (in progress):**

- [x] FEAT-014 bookings: independent Stage 8 review done; fixes merged in PR #65 and migration applied to staging (staff reschedule/reassign, cancel permission, date-window lists, status guards with undo). Open: KI-06 refunds, KI-07 availability grid, KI-08 midnight end.
- [x] Security: SEC-AUTH-03 mitigated (live session check, merged in PR #66; staging verified 2026-12-08 with simulated live and revoked tokens against the hosted `auth.sessions`); SEC-PORTAL-01 mitigated (portal closed in the database on staging); SEC-AUTH-01 mitigated (hosted Auth limits); SEC-RPC-01 analysed and accepted; SEC-AUTH-02 fixed in code, hosted verification needs email (D-08).
- [x] FEAT-014 follow-ups: free times per provider (PR #67, KI-07, one row per provider so large teams stay under the API row cap); paid cancellations and refunds (PR #68, KI-06; cancellation-fee policy needs a Product Owner decision). Next.js 16.5 (PR #61). All merged and applied to staging.
- [x] KI-04 role-assignment race (PR #70): reproduced with two live sessions and fixed; on staging.
- [x] Load check (PR #71): 30 RLS policies evaluated permissions per row; on 144k synthetic bookings the dashboard took 10.6 s (now 5 ms) and the week list 1.1 s (now 26 ms). Independent review: no findings above nit. The finance dashboard and payments list (over 5 minutes) now take about 0.12 s. Results in `docs/RELEASE_HANDOVER.md` §C; on staging.
- [ ] KI-08 (booking ending exactly at midnight): low priority, branches close before 24:00.
- [ ] Pilot acceptance on staging: checklist `docs/PILOT_ACCEPTANCE.md` (test accounts from Platform Console → Staging test users).
- [ ] Product Owner: Resend account and sending domain DNS (D-08), production Supabase/Vercel projects and plan (SEC-INFRA-02 leaked-password protection needs a paid plan), GitHub plan for branch protection (SEC-INFRA-01).

## Release stabilization (2026-12-07)

Feature freeze: no new modules until the pilot core is verified. Modules outside the pilot scope stay in the code, disabled.

**Verified state of `main` (`e2993c2`):**

- CI run 47339243017: quality, db and e2e passed. Browser suite: 208 passed, 0 failed, 16 skipped.
- Local re-run on 2026-12-07: format, lint (0 errors, 2 warnings), typecheck, 454/454 unit tests, 955/955 pgTAP, concurrency checks, types drift guard (issue #25: no drift) and restore drill all passed.
- Security workflow failed on every run since 2026-11-27: all 8 CodeQL findings are in `prototype/` (read-only, never served). Fixed by scoping CodeQL to shipped code.

**Phase 0 checklist:**

- [x] CodeQL scoped to shipped code (`.github/codeql/codeql-config.yml`); `prototype/` excluded from Vercel uploads
- [x] Issue #25 (types drift): guard passes in CI and locally
- [x] Browser suite and restore drill green on `main` (the 4 mobile failures in the 2026-12-02 handover are resolved)
- [x] Dependabot: majors no longer grouped with routine bumps; `@types/node` held to the Node 22 runtime
- [x] PR #52 closed (TypeScript 7 breaks typescript-eslint); PR #51 rebased and merged after green CI
- [ ] Branch protection on `main`: the repository is public since 2026-12-08 (free CI and protection); the ruleset is set by the owner in GitHub settings (required checks quality, db, e2e, gitleaks, codeql, audit)
- [x] Staging migration versions reconciled with the repository (checked 2026-12-08: 79 hosted versions match the 79 repository files exactly)

**Feature stage summary:** stage 10: FEAT-001…004, 008. Stage 8: FEAT-006, 007, 009…013. Code implemented, not independently reviewed or staged end to end: FEAT-014, 016…033. FEAT-005: stage 8 (pilot scope).

## Phase checklist

### Phase 0: Discovery (done)

- [x] Extract and preserve the prototype in `prototype/` (unchanged)
- [x] Static audit of all source files → `docs/FRONTEND_AUDIT.md`
- [x] Run bundled tests (2 pass, 2 not run: Python Playwright missing) → `docs/TESTING.md`
- [x] Visual baseline: 27 screenshots → `docs/baseline/screenshots/`
- [x] Verify platform facts against official docs (Supabase, Resend, Vercel, Next.js, Claude Code, Codex)

### Phase 1: Engineering foundation proposal (done)

- [x] AGENTS.md, CLAUDE.md, governance files
- [x] Feature inventory, gap analysis, business rules, traceability
- [x] Architecture, database, auth, user management, onboarding, permissions, email, threat model, environments, deployment, testing
- [x] ADR-0001 … ADR-0006
- [x] Roadmap, costs, decisions, risk register, technical debt

### Phase 2: Approval (done)

- [x] Product Owner approved all recommendations on 2026-11-25; region Mumbai (decision log in ROADMAP.md)

### Phase 3: Implementation (in progress)

1. [x] FEAT-001 Next.js shell + ported design system + components; local Supabase via CLI/Docker; CI (quality, db, e2e, gitleaks, codeql); visual-regression harness
2. [x] FEAT-002 Database foundation migrations: tenants, branches, profiles, memberships, permissions, roles, audit, rate limits, RLS helpers + pgTAP
3. [x] FEAT-003 Authentication: login, logout, recovery, account-state pages, `proxy.ts`, profile, change password, TOTP MFA
4. [x] FEAT-004 Roles & permissions: catalogue seed, system roles, custom role CRUD (port of prototype screen), delegation RPCs
5. [~] FEAT-008a Platform admin bootstrap + platform console (in review); FEAT-008b onboarding wizard after FEAT-006 (D-14)
6. [~] FEAT-007 Email platform: provider interface, templates, outbox, worker, webhooks, Mailpit locally (locally verified on `feat/FEAT-007-email-platform`; Stage 8 review pending; Resend/SMTP setup needs D-08)
7. [~] FEAT-006 Invitations: invite/resend/revoke, accept flows (new + existing user), expiry job (locally verified on `feat/FEAT-006-invitations`; Stage 8 review findings fixed; reconciliation job deferred)
8. [~] FEAT-005 User management: members list, status changes, last-admin guard, role changes (pilot scope built and locally verified; review + merge pending)
9. [ ] FEAT-009 Audit viewer (port of Activity & audit): locally verified on `feat/FEAT-009-audit-viewer`, independent review findings fixed
10. [ ] Security verification pass (cross-tenant suite, escalation, revocation, redirects), independent review
11. [x] Staging setup: Supabase staging + Vercel (https://serviceops-staging.vercel.app); Resend keys pending (FEAT-007)
12. [ ] Wave 2 business modules, one feature at a time (FEAT-010 … FEAT-018)
    - [~] FEAT-010 Business settings & branches: locally verified on `feat/FEAT-010-settings-branches`; independent review pending
    - [~] FEAT-011 Services & resources: locally verified on `feat/FEAT-011-services-resources`; Stage 8 review findings fixed
    - [~] FEAT-012 Staff, rosters & leave: locally verified on `feat/FEAT-012-staff-rosters`; Stage 8 review findings fixed
13. [ ] Production release plan (separate approval)

## Enterprise integration (2026-12-01)

See [Enterprise integration status](docs/ENTERPRISE_INTEGRATION.md). Draft PR #43 consolidates modules; CI, independent review and deployment gates remain open.

## Release hardening (2026-12-02)

Stacked PR #45 implements security, reliability, concurrency and query-performance hardening without changing hosted staging. See [release hardening](docs/RELEASE_HARDENING.md) for actual evidence and outstanding gates.

## Current release verification (2026-12-02)

Draft PR #46 stacks browser verification and follow-up hardening on PR #45. See the [release handover](docs/RELEASE_HANDOVER.md) for the exact CI, open engineering and security gates, and Product Owner actions. See the [operations runbook](docs/operations-runbook.md) for deployment and restoration.

## Outstanding blockers

- Merges to `main` are delegated to the engineering agent (D-13), with green CI and an independent review.
- D-08 sending domain is provisional (`notify.btapinc.com`); DNS changes need approval before staging email tests (FEAT-007).
- PO accounts (Supabase staging/production, Vercel, Resend) are needed from the staging step.
