# Project Plan

Overall implementation plan and live status. Feature-level detail lives in `docs/features/FEAT-xxx/PLAN.md` and `STATUS.md`. Roadmap and decisions: [ROADMAP.md](ROADMAP.md).

## Current status

| Field | Value |
|---|---|
| Phase | **Phase 2: findings presented; waiting for Product Owner approval** |
| Last updated | 2026-11-25 |
| Current task | None (blocked on approval of D-01, D-04, D-05, D-06, D-07) |
| Next recommended task | Wave 0 / FEAT-001 step 1: scaffold the Next.js app and port `styles.css` |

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

### Phase 2: Approval (in progress)
- [ ] Product Owner reviews findings and answers D-01 … D-12

### Phase 3: Implementation (after approval)
1. [ ] FEAT-001 Next.js shell + ported design system + components; local Supabase via CLI/Docker; CI (quality, db, e2e, gitleaks, codeql); visual-regression harness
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
- Product Owner decisions D-01 … D-12 ([ROADMAP.md](ROADMAP.md#decisions-requiring-product-owner-approval)).
- No access to the PO's GitHub/Supabase/Vercel/Resend accounts (not needed until staging).
