# Project Plan

Overall implementation plan and live status. Feature-level detail lives in `docs/features/FEAT-xxx/PLAN.md` and `STATUS.md`. Roadmap and decisions: [ROADMAP.md](ROADMAP.md).

## Current status

| Field                 | Value                                                                        |
| --------------------- | ---------------------------------------------------------------------------- |
| Phase                 | **Phase 3: implementation. Wave 0 (FEAT-001) complete and locally verified** |
| Last updated          | 2026-11-25                                                                   |
| Current task          | None: FEAT-001 done, waiting to start FEAT-002                               |
| Next recommended task | FEAT-002 Tenancy & database foundation (Wave 1)                              |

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
2. [ ] FEAT-002 Database foundation migrations: tenants, branches, profiles, memberships, permissions, roles, audit, rate limits, RLS helpers + pgTAP
3. [ ] FEAT-003 Authentication: login, logout, recovery, account-state pages, `proxy.ts`, profile, change password, TOTP MFA
4. [ ] FEAT-004 Roles & permissions: catalogue seed, system roles, custom role CRUD (port of prototype screen), delegation RPCs
5. [ ] FEAT-008 Platform admin bootstrap script + tenant provisioning wizard (ported)
6. [ ] FEAT-007 Email platform: provider interface, templates, outbox, worker, webhooks, Mailpit locally, Supabase SMTP config docs
7. [ ] FEAT-006 Invitations: invite/resend/revoke, accept flows (new + existing user), expiry & reconciliation jobs
8. [ ] FEAT-005 User management: members list, status changes, last-admin guard, role changes
9. [ ] FEAT-009 Audit viewer (port of Activity & audit)
10. [ ] Security verification pass (cross-tenant suite, escalation, revocation, redirects), independent review
11. [ ] Staging setup (with PO): Supabase staging, Resend test domain/keys, Vercel preview
12. [ ] Wave 2 business modules, one feature at a time (FEAT-010 … FEAT-018)
13. [ ] Production release plan (separate approval)

## Outstanding blockers

- No GitHub repository connected yet: CI workflows are written and their steps were run locally, but they have not run on GitHub.
- D-08 (sending domain) open: needed before staging email tests (FEAT-007), not before.
- PO accounts (Supabase, Vercel, Resend) are needed only from the staging step.
