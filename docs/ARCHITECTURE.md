# Target Architecture (approved 2026-11-25)

Covers the system, frontend and backend architecture in one place, so there is a single source of truth instead of separate frontend and backend documents. Decisions are recorded in [decisions/](decisions/).

## 1. Principles

Modular monolith · security enforced in the database (RLS) **and** the server, never only in the UI · Supabase-native features before custom code · no new paid vendors without approval · small, testable increments · preserve the prototype's visual identity.

## 2. System context

```mermaid
flowchart LR
  U[Staff & admins<br/>browser / mobile] -->|HTTPS| V
  subgraph V[Vercel]
    N[Next.js 16 app<br/>Server Components, Server Actions,<br/>Route Handlers, proxy.ts]
    C[Vercel Cron<br/>email outbox, reconciliation]
  end
  N -->|user-scoped client<br/>publishable key + user JWT| S
  N -->|privileged, server-only<br/>secret key, justified ops| S
  subgraph S[Supabase]
    A[Auth]
    P[(PostgreSQL + RLS)]
    ST[Storage<br/>private buckets]
  end
  A -->|custom SMTP| R[Resend]
  N -->|transactional API| R
  R -->|signed webhooks| N
  C --> N
```

## 3. Technology decisions

| Layer           | Choice                                                                                                                      | Why                                                                                                                              | ADR      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Web framework   | **Next.js 16 (App Router) + TypeScript (strict)**                                                                           | Official Supabase SSR support with httpOnly cookies, first-class on Vercel, server-side code for privileged operations, testable | ADR-0001 |
| Styling         | **The prototype's `styles.css`, ported as-is** (global CSS + CSS variables), split into files over time                     | Zero visual drift; no Tailwind/UI-kit rewrite                                                                                    | ADR-0001 |
| Backend         | Same Next.js app: Server Actions and Route Handlers call domain services; transactional rules live in PostgreSQL functions  | No separate API server to host; one deployment                                                                                   | ADR-0002 |
| Database        | Supabase PostgreSQL, RLS on every exposed table, migrations in `supabase/migrations`                                        | Confirmed stack                                                                                                                  | ADR-0003 |
| Auth            | Supabase Auth (email + password, TOTP MFA), `@supabase/ssr`, `getClaims()` for routing and `getUser()` for sensitive checks | Confirmed stack; current official guidance                                                                                       | ADR-0003 |
| Invitations     | Application invitation record + Supabase-issued session at acceptance                                                       | Supabase invite links expire with the global OTP setting (1 h default) and fail for existing users                               | ADR-0004 |
| Email           | Supabase Auth → Resend SMTP; application email → Resend API through an `EmailProvider` interface + Postgres outbox          | Confirmed stack; durable retries without a queue vendor                                                                          | ADR-0005 |
| Validation      | Zod schemas shared by forms and server                                                                                      | One schema per contract                                                                                                          | —        |
| Rate limiting   | PostgreSQL-backed fixed-window limiter (RPC) for application actions; Supabase Auth's built-in limits for auth endpoints    | Works serverless, no new vendor. Upstash Redis is the upgrade path if load requires it                                           | ADR-0006 |
| Jobs            | Postgres outbox + Vercel Cron (Pro: per minute) + immediate attempt after commit                                            | No long-running processes in request handlers                                                                                    | ADR-0005 |
| Testing         | Vitest (unit), pgTAP via `supabase test db` (DB/RLS), Playwright (E2E + visual regression vs baseline)                      | See [TESTING.md](TESTING.md)                                                                                                     | —        |
| Package manager | pnpm (none existed; pnpm is fast and lockfile-strict)                                                                       | Low-risk choice, documented                                                                                                      | —        |

## 4. Repository layout (target)

```text
/                       Next.js app at repository root
├── src/
│   ├── app/
│   │   ├── (auth)/          login, forgot-password, reset-password, invite/[token], account states
│   │   ├── (app)/app/       authenticated workspace (ported prototype screens)
│   │   ├── (platform)/platform/  platform console (platform admins, aal2)
│   │   ├── auth/confirm/route.ts      token_hash verification (recovery, email change)
│   │   └── api/webhooks/resend/route.ts, api/jobs/*/route.ts
│   ├── modules/<module>/    identity, tenancy, access, users, onboarding, email, audit, platform, (business modules later)
│   │   ├── schema.ts        Zod contracts
│   │   ├── service.ts       business logic (no framework imports)
│   │   ├── repository.ts    data access (Supabase client injected)
│   │   └── actions.ts       Server Actions (thin: authn → validate → service)
│   ├── lib/supabase/        server.ts, browser.ts, admin.ts (server-only, guarded by `import 'server-only'`)
│   ├── lib/http/            errors, request IDs, safe redirects
│   ├── components/          ported UI primitives (Card, Badge, Table, Modal, Toast, Field…)
│   ├── styles/              prototype styles.css (verbatim) + auth additions
│   └── proxy.ts             session refresh + route gating (Next 16)
├── emails/                  email templates (React Email or plain TSX → HTML + text)
├── supabase/                config.toml, migrations/, tests/ (pgTAP), templates/ (auth emails), seed.sql
├── tests/                   unit/, e2e/, visual/
├── prototype/               the original v1.2 prototype, read-only reference
└── docs/
```

## 5. Layering and request flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as proxy.ts
  participant SA as Server Action
  participant SV as Service
  participant DB as Postgres (RLS)
  B->>P: request + auth cookies
  P->>P: refresh session (getClaims), redirect unauthenticated
  P->>SA: forward
  SA->>SA: getUser() for sensitive ops, Zod validate, rate limit
  SA->>SV: call with user-scoped Supabase client
  SV->>DB: query / RPC as the user (RLS applies)
  DB-->>SV: rows or error (permission + tenant checks in policies)
  SV-->>SA: result
  SA-->>B: typed result / error code
```

Rules:

1. **UI never decides security.** Hidden buttons are a convenience. The server re-checks permissions, and RLS re-checks tenancy and permissions.
2. **User-scoped client by default.** The secret-key client lives in `lib/supabase/admin.ts`, can only be imported server-side, and is used only for operations listed in [PERMISSIONS.md §Privileged operations](PERMISSIONS.md#privileged-operations).
3. **Transactions in the database.** Multi-row invariants (booking, payment, invitation acceptance, role changes) are PostgreSQL functions that run in one transaction.
4. **External calls after commit.** Email is written to the outbox in the same transaction as the business change and sent afterwards.

## 6. Tenancy model

- Shared database, shared schema, `tenant_id uuid not null` on every tenant-owned table, with a composite FK to the parent where it prevents cross-tenant references (for example `(tenant_id, branch_id)`).
- The active tenant comes from the URL (`/app/[tenantSlug]/…`) **and is verified against the caller's active membership** in every policy (`private.has_permission(tenant_id, 'code')`). A forged tenant ID returns nothing.
- Branch scope: role assignments may carry `branch_id`; policies on branch-owned tables check `private.has_branch_access(tenant_id, branch_id, 'code')`.
- Platform admins are a separate table (`platform_admins`). They access tenant data only through audited platform functions, not through blanket RLS bypass.
- Storage: one private bucket per data class; object paths start with `tenant_id/`; storage policies reuse the same helper functions.

## 7. Frontend migration approach

1. Port `styles.css` verbatim and build React components that emit the **same class names and markup** as the prototype's helpers (`card()`, `table()`, `badge()`, `field()`, `pageHead()`, `layout()`).
2. Build the new auth and user screens with those components first (Foundation wave).
3. Port business screens module by module, replacing `db.*` reads with server queries. Each port is checked against `docs/baseline/screenshots` (Playwright visual comparison with a tolerance) and keeps the existing behaviour described in [BUSINESS_RULES.md](BUSINESS_RULES.md).
4. The prototype stays runnable in `prototype/` until the last module is ported.

## 8. Non-functional targets (initial)

| Attribute              | Target                                                                     |
| ---------------------- | -------------------------------------------------------------------------- |
| p95 page server time   | < 500 ms for list pages at 10k rows/tenant                                 |
| Availability check     | < 300 ms p95                                                               |
| Accessibility          | WCAG 2.2 AA on new screens; fix contrast in ported screens                 |
| Browser support        | Last 2 versions of Chrome, Edge, Safari, Firefox; Android Chrome           |
| RPO / RTO (production) | 24 h / 4 h on Supabase Pro daily backups; PITR is an optional paid upgrade |
