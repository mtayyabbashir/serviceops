# Project Plan

Overall implementation plan and live status. Feature-level detail lives in `docs/features/FEAT-xxx/PLAN.md` and `STATUS.md`. Roadmap and decisions: [ROADMAP.md](ROADMAP.md).

## Current status

| Field                 | Value                                                                                |
| --------------------- | ------------------------------------------------------------------------------------ |
| Phase                 | **Phase 3: implementation. Wave 0 and FEAT-002…004 merged to `main` and on staging** |
| Last updated          | 2026-11-25                                                                           |
| Current task          | FEAT-008a platform console: Stage 8 review, then PR and staging                      |
| Next recommended task | FEAT-008 platform bootstrap and tenant provisioning, then FEAT-007 email (Resend)    |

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
8. [ ] FEAT-005 User management: members list, status changes, last-admin guard, role changes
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
