# FEAT-001: Implementation Plan

- [x] Feature branch `feat/FEAT-001-engineering-foundation`
- [x] package.json (pnpm 10, exact versions, build-script allow-list), Node 22 (`.nvmrc`)
- [x] TypeScript strict, ESLint (Next core-web-vitals + TS), Prettier, Vitest, Playwright configs
- [x] Port `styles.css` verbatim → `src/styles/prototype.css` (hash test); additions in `src/styles/app.css`
- [x] Extract icons by script (`scripts/extract-icons.mjs`) → `src/components/ui/icon-paths.ts`
- [x] UI primitives: Icon, Badge, PageHead, Card, Stat, EmptyState, DataTable, Button, Field, Modal, Toast
- [x] AppShell (sidebar, top bar, mobile menu), permission-driven navigation module + permission catalogue
- [x] Routes: `/` redirect, `/app/[tenant]` overview, `/app/[tenant]/[section]` placeholders, not-found, `/dev/ui` (non-production)
- [x] Baseline security headers in `next.config.ts`; `vercel.json` region `bom1`
- [x] Env contract (`src/lib/env.ts`)
- [x] Supabase CLI 3.1.0 dev dependency, `supabase/config.toml` with approved auth settings, security baseline migration, pgTAP guard test, local-only reset wrapper
- [x] Unit tests, E2E (shell, nav, mobile, a11y, 404, headers, visual), prototype region comparison script
- [x] Playwright Docker runner for renderer-consistent snapshots; baseline re-captured in the same image
- [x] CI (`ci.yml`: quality, db, e2e) + `security.yml` (gitleaks, CodeQL) + Dependabot, actions pinned to SHAs
- [x] Independent review (Stage 8) and fixes
- [x] Docs: VERIFICATION, STATUS, PLAN.md, CHANGELOG, ENVIRONMENTS, README, TECHNICAL_DEBT
