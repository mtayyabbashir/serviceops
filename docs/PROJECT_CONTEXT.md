# Project Context

> Single source of truth for _what this product is_ and _where the project stands_. Update at the end of every phase.

## Product

**ServiceOps Enterprise** is a multi-tenant SaaS for appointment-based service businesses (dental, aesthetic and physiotherapy clinics, salons, fitness studios, sports facilities and similar). The initial market is **Lahore, Pakistan**: currency PKR, time zone `Asia/Karachi`, mobile numbers in Pakistani format (`03xx-xxxxxxx`), and local payment methods (cash, card, bank transfer, JazzCash, Easypaisa).

| Actor                  | Description (observed in prototype)                                     |
| ---------------------- | ----------------------------------------------------------------------- |
| SaaS Platform Admin    | Operates the platform: onboards businesses, manages plans, support desk |
| Business Admin (owner) | Runs one business (tenant): staff, services, finance, settings, roles   |
| Branch Manager         | Supervises one branch                                                   |
| Receptionist           | Bookings, check-in, customers, enquiries, checkout                      |
| Service Provider       | Sees own appointments, schedule, tasks                                  |
| Cashier                | Payments, invoices, packages, stock sales                               |
| Mobile Booking Agent   | Booking-only, mobile-first, least privilege                             |
| Custom roles           | Tenant-defined permission sets (branch or organization scope)           |
| Customer               | Self-service portal: book, reschedule, cancel, packages                 |

## Tenancy

**Multi-tenant** (verified from the prototype: `tenants` entity, tenant switching, per-tenant data on every record, platform-level console). A second isolation level, **branch**, applies to branch-scoped roles. See [ARCHITECTURE.md](ARCHITECTURE.md) and [PERMISSIONS.md](PERMISSIONS.md).

## Current state (2026-11-25)

| Area           | State                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend       | Next.js 16 + TypeScript app shell with the prototype design system ported verbatim (Wave 0). The prototype v1.2 stays in [`prototype/`](../prototype/) as the reference. |
| Backend        | Next.js Server Actions + PostgreSQL functions; sign-in, sessions, recovery, profile, MFA implemented (FEAT-003)                                                          |
| Database       | Tenancy/identity foundation with branch-aware RLS, audit log, rate limiter (FEAT-002); local only, no remote project yet                                                 |
| Authentication | Supabase Auth: invitation-only, httpOnly sessions, recovery, TOTP MFA, admin MFA gate (FEAT-003, locally verified)                                                       |
| Email          | Supabase Auth emails via local Mailpit (recovery, password-changed). Resend not yet connected (FEAT-007)                                                                 |
| Tests          | 73 unit, 111 pgTAP, 69 E2E against a real local stack; CI runs all of them on GitHub                                                                                     |
| Hosting        | Vercel config (`bom1`, Mumbai) ready; not deployed (needs PO accounts)                                                                                                   |
| Phase          | **Phase 3: Wave 1 in progress** (FEAT-002 PR #2; FEAT-003 locally verified)                                                                                              |

## Confirmed technology choices (from the Product Owner)

Supabase (PostgreSQL, Auth, Storage), Resend, GitHub, GitHub Actions, Vercel, Docker + Supabase CLI for local development, Codex and Claude Code as AI developers, OWASP ASVS and API Top 10 as security baselines.

## Approved architecture (2026-11-25)

Next.js (App Router) + TypeScript on Vercel as frontend **and** backend (modular monolith), with the prototype's design system ported unchanged. Supabase region Mumbai (`ap-south-1`). Decision log: [../ROADMAP.md](../ROADMAP.md#decision-log). See [decisions/ADR-0001-application-framework.md](decisions/ADR-0001-application-framework.md).

## Key documents

- Discovery: [FRONTEND_AUDIT.md](FRONTEND_AUDIT.md), [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md), [GAP_ANALYSIS.md](GAP_ANALYSIS.md), [BUSINESS_RULES.md](BUSINESS_RULES.md)
- Design: [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), [AUTHENTICATION.md](AUTHENTICATION.md), [USER_MANAGEMENT.md](USER_MANAGEMENT.md), [USER_ONBOARDING.md](USER_ONBOARDING.md), [PERMISSIONS.md](PERMISSIONS.md), [EMAIL_ARCHITECTURE.md](EMAIL_ARCHITECTURE.md)
- Safety: [THREAT_MODEL.md](THREAT_MODEL.md), [RISK_REGISTER.md](RISK_REGISTER.md), [../SECURITY.md](../SECURITY.md)
- Delivery: [../PLAN.md](../PLAN.md), [../ROADMAP.md](../ROADMAP.md), [ENVIRONMENTS.md](ENVIRONMENTS.md), [DEPLOYMENT.md](DEPLOYMENT.md), [TESTING.md](TESTING.md)
