# FEAT-001: Engineering Foundation: Requirement

**Wave:** 0 · **Approved by PO:** 2026-11-25 ("approve all recommendations, Mumbai, start with wave 0")

## Business objective

Give the product a production-grade codebase that looks exactly like the approved prototype and has automated quality gates, so Wave 1 (logins, users, invitations) can be built safely and quickly.

## Actors

Engineering (AI agents, reviewers), Product Owner (reviews previews). No end-user functionality yet.

## Affected modules

New: application shell, design system, local database tooling, CI. Prototype: read-only reference.

## Scope

1. Next.js 16 + TypeScript (strict) app at the repository root, pnpm.
2. Prototype stylesheet ported **verbatim**; React components reproducing the prototype's markup (shell, sidebar, top bar, page head, card, stat, badge, table, empty state, field, button, modal, toast, icons).
3. Navigation driven by permission codes (PERMISSIONS.md), not role names.
4. A preview workspace (`/app/preview/...`) demonstrating the shell; every navigation item opens a placeholder page in the prototype style. No business data.
5. Baseline security headers.
6. Local Supabase (CLI as a dev dependency, Docker), `config.toml`, a database guard test that fails if any `public` table lacks RLS.
7. Tooling: ESLint, Prettier, TypeScript check, Vitest, Playwright (E2E, accessibility, visual regression).
8. GitHub Actions CI and Dependabot; Vercel region set to Mumbai (`bom1`) to sit next to Supabase `ap-south-1`.

## Out of scope

Authentication, the Supabase client libraries in app code, the database schema (FEAT-002+), real data, deployment to Vercel (needs PO accounts).

## Assumptions

- A1: The preview workspace is replaced by authenticated routes in FEAT-003; it shows no data, so exposing it in preview deployments is harmless.
- A2: The CSP with nonces is introduced with `proxy.ts` in FEAT-003; Wave 0 sets the other headers.
- A3: Accessibility fixes that don't change the look (label associations, button names) are applied during the port; contrast changes are deferred to an explicit, documented decision (TD-14).

## Open questions

None blocking.
