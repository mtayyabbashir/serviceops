# Roadmap (proposed, waiting for approval)

## Waves

```mermaid
flowchart LR
  F0[Wave 0<br/>Engineering foundation] --> F1[Wave 1<br/>Identity & access]
  F1 --> F2[Wave 2<br/>Pilot business core]
  F2 --> G[Wave 3<br/>Growth modules]
  G --> L[Wave 4<br/>Scale & enterprise]
```

| Wave | Features | Outcome | Size |
|---|---|---|---|
| **0 Engineering foundation** | FEAT-001 Next.js app shell with ported design system and UI components, local Supabase + Docker, CI quality gates, visual-regression harness | Empty but deployable, styled shell; CI green | M |
| **1 Identity & access** | FEAT-002 Tenancy & DB foundation (tenants, branches, profiles, memberships, audit, RLS helpers) · FEAT-003 Authentication (all auth screens, sessions, recovery, MFA) · FEAT-004 Roles & permissions · FEAT-005 User management · FEAT-006 Invitations & onboarding · FEAT-007 Email platform (Resend SMTP + API + outbox + webhooks) · FEAT-008 Platform admin bootstrap & tenant provisioning · FEAT-009 Audit log viewer | A real business owner can be invited, sign in, invite staff with roles, and every action is tenant-isolated and audited | XL |
| **2 Pilot business core** | FEAT-010 Settings & branches · FEAT-011 Services & resources · FEAT-012 Staff, rosters & leave · FEAT-013 Customers (minimal search, inline create) · FEAT-014 Booking & availability (atomic) incl. Quick booking · FEAT-015 Front desk & status · FEAT-016 Payments, invoices & refunds · FEAT-017 Booking confirmation emails · FEAT-018 Overview dashboard | A pilot clinic can run daily bookings and front desk on real data | XL |
| **3 Growth** | Packages, inventory, leads, tasks, reports/analytics, WhatsApp Business confirmations (official API), CSV exports, notifications | Feature parity with the prototype's main modules | L |
| **4 Scale** | Customer portal (D-05), subscriptions/billing, workflows, integrations/API keys, support console with break-glass access, industry packs, data warehouse | Commercial scale | XL |

Sizes are relative (S < M < L < XL). Each feature gets its own FSD/TSD with a sharper estimate before implementation.

## Estimated operating costs (USD/month, verified on official pricing pages 2026-11-25; prices change)

| Item | Now (build) | Production launch | Notes |
|---|---|---|---|
| Supabase | $0 (local + Free staging) | **$25** Pro (production) | Free projects pause after ~1 week idle and have no automatic backups, which is unsuitable for production. PITR and compute upgrades optional, extra |
| Vercel | $0 (Hobby for personal evaluation only) | **$20** per member seat (Pro) | Hobby is limited to non-commercial use; Pro also gives per-minute cron |
| Resend | $0 (Free: 3,000/month, 100/day, 3 domains) | $0 → **$20** Pro (50,000/month) when volume exceeds Free | Daily cap of 100 on Free is the likely first limit |
| Domain | — | ~$1/month (≈ $10–15/year) if not already owned | |
| GitHub | $0 (private repos on Free) | $0 | Advanced Security features may need a paid plan for private repos (check during setup) |
| **Total** | **$0** | **≈ $45–65/month** + domain | Excludes WhatsApp Business messaging fees (Wave 3) and payment gateways |

No other paid services are proposed (rate limiting and job queue use Postgres; MFA is TOTP, which is free).

## Decisions requiring Product Owner approval

| ID | Decision | Recommendation | Business / security / cost impact |
|---|---|---|---|
| D-01 | Port the prototype to Next.js 16 + TypeScript (ADR-0001) | **Approve** | Secure cookie-based auth and server-side logic; the UI look is preserved; higher upfront effort than patching the prototype |
| D-02 | Paid plans for production (Supabase Pro, Vercel Pro) | Approve **at launch time**, not now | ≈ $45/month; build phase stays free |
| D-03 | Supabase region | Singapore or Mumbai (nearest to Lahore) | Latency and data-residency implications; cannot be changed later without migration |
| D-04 | Invitation mechanism (ADR-0004) | **Option B**: 7-day app invitation exchanged for a Supabase session | Better UX and revocation; one well-protected custom token |
| D-05 | Customer self-service portal accounts | **Defer to Wave 4**; keep staff-only auth now | Reduces the attack surface and scope; the prototype's customer screens remain a reference |
| D-06 | System role permission matrix (PERMISSIONS.md §2) | **Approve**, incl. refunds restricted to Admin/Branch Manager/Cashier | Fixes the prototype's ungated refunds |
| D-07 | MFA mandatory for Business Admins before production | **Approve** (platform admins mandatory regardless) | Small onboarding friction; strong protection of tenant data |
| D-08 | Sending domain (e.g. `notify.<yourdomain>`) | Provide your domain | Needed before staging email tests; DNS changes only with your approval |
| D-09 | Pilot (Wave 2) scope as listed | Approve, or reorder | Determines what a pilot clinic can do first |
| D-10 | Data retention defaults (DATABASE.md §8) | Approve or adjust | Privacy and storage |
| D-11 | Legal/privacy review for medical tenants (patient data) in Pakistan | Engage counsel before onboarding clinics with real patient data | Compliance cannot be claimed without assessment |
| D-12 | Pricing plans shown in the prototype (Rs 4,900 / 9,900 / 17,900) | Confirm whether they're real | Only affects Wave 4 billing |
