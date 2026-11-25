# Project Context

> Single source of truth for *what this product is* and *where the project stands*. Update at the end of every phase.

## Product

**ServiceOps Enterprise** is a multi-tenant SaaS for appointment-based service businesses (dental, aesthetic and physiotherapy clinics, salons, fitness studios, sports facilities and similar). The initial market is **Lahore, Pakistan**: currency PKR, time zone `Asia/Karachi`, mobile numbers in Pakistani format (`03xx-xxxxxxx`), and local payment methods (cash, card, bank transfer, JazzCash, Easypaisa).

| Actor | Description (observed in prototype) |
|---|---|
| SaaS Platform Admin | Operates the platform: onboards businesses, manages plans, support desk |
| Business Admin (owner) | Runs one business (tenant): staff, services, finance, settings, roles |
| Branch Manager | Supervises one branch |
| Receptionist | Bookings, check-in, customers, enquiries, checkout |
| Service Provider | Sees own appointments, schedule, tasks |
| Cashier | Payments, invoices, packages, stock sales |
| Mobile Booking Agent | Booking-only, mobile-first, least privilege |
| Custom roles | Tenant-defined permission sets (branch or organization scope) |
| Customer | Self-service portal: book, reschedule, cancel, packages |

## Tenancy

**Multi-tenant** (verified from the prototype: `tenants` entity, tenant switching, per-tenant data on every record, platform-level console). A second isolation level, **branch**, applies to branch-scoped roles. See [ARCHITECTURE.md](ARCHITECTURE.md) and [PERMISSIONS.md](PERMISSIONS.md).

## Current state (2026-11-25)

| Area | State |
|---|---|
| Frontend | Interactive prototype v1.2 (vanilla HTML/CSS/JS, ~6,100 formatted lines, all data in browser `localStorage`). Kept verbatim in [`prototype/`](../prototype/). |
| Backend | **None** |
| Database | **None** (synthetic seed generated in the browser) |
| Authentication | **None**: a role switcher simulates identities |
| Email | **None**: WhatsApp confirmations are simulated log entries |
| Tests | 2 Node VM tests pass; 2 Python Playwright tests exist (not run here: Python Playwright isn't installed) |
| Hosting | Static files only; no Vercel config |
| Phase | **Phase 2: findings presented, waiting for Product Owner approval** |

## Confirmed technology choices (from the Product Owner)

Supabase (PostgreSQL, Auth, Storage), Resend, GitHub, GitHub Actions, Vercel, Docker + Supabase CLI for local development, Codex and Claude Code as AI developers, OWASP ASVS and API Top 10 as security baselines.

## Proposed (waiting for approval)

Next.js (App Router) + TypeScript on Vercel as frontend **and** backend (modular monolith), with the prototype's design system ported unchanged. See [decisions/ADR-0001-application-framework.md](decisions/ADR-0001-application-framework.md).

## Key documents

- Discovery: [FRONTEND_AUDIT.md](FRONTEND_AUDIT.md), [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md), [GAP_ANALYSIS.md](GAP_ANALYSIS.md), [BUSINESS_RULES.md](BUSINESS_RULES.md)
- Design: [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), [AUTHENTICATION.md](AUTHENTICATION.md), [USER_MANAGEMENT.md](USER_MANAGEMENT.md), [USER_ONBOARDING.md](USER_ONBOARDING.md), [PERMISSIONS.md](PERMISSIONS.md), [EMAIL_ARCHITECTURE.md](EMAIL_ARCHITECTURE.md)
- Safety: [THREAT_MODEL.md](THREAT_MODEL.md), [RISK_REGISTER.md](RISK_REGISTER.md), [../SECURITY.md](../SECURITY.md)
- Delivery: [../PLAN.md](../PLAN.md), [../ROADMAP.md](../ROADMAP.md), [ENVIRONMENTS.md](ENVIRONMENTS.md), [DEPLOYMENT.md](DEPLOYMENT.md), [TESTING.md](TESTING.md)
