# Environments & Local Development (proposed)

## 1. Environment matrix

| | Local | CI (automated tests) | Preview / Staging | Production |
|---|---|---|---|---|
| App | `pnpm dev` (localhost:3000) | GitHub Actions runner | Vercel Preview deployments (per PR) + a `staging` branch deployment | Vercel Production (custom domain) |
| Supabase | Local stack via Supabase CLI + Docker | Local stack started in the CI job | **Separate** Supabase project `serviceops-staging` (Free tier acceptable; it pauses when idle) | **Separate** project `serviceops-prod` on **Pro** |
| Data | Synthetic `seed.sql` | Synthetic, recreated each run | Synthetic only | Real customer data |
| Auth email | Mailpit (http://localhost:54324) | Mailpit / FakeProvider | Resend SMTP with a non-production key | Resend SMTP, production key, verified domain |
| App email | Mailpit/Console provider | FakeProvider | Resend with `EMAIL_ALLOWED_RECIPIENTS` allow-list | Resend, no allow-list |
| Secrets | `.env.local` (git-ignored, local keys printed by `supabase status`) | GitHub Actions secrets only where unavoidable (none needed for local stack) | Vercel *Preview* env vars | Vercel *Production* env vars only |
| Redirect URLs | `http://localhost:3000/**` | same | Staging URL + preview pattern (staging project only) | Exact production URLs only |

Preview deployments **never** receive production credentials: Vercel env vars are scoped per environment, and production keys exist only in "Production".

## 2. Environment variables

See [../.env.example](../.env.example). Summary:

| Variable | Exposure | Environments | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | all | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public (safe with RLS) | all | Client/server user-scoped access |
| `NEXT_PUBLIC_APP_URL` | Public | all | Absolute links, redirects |
| `SUPABASE_SECRET_KEY` | **Secret, server-only** | all except CI unit tests | Privileged admin operations (see PERMISSIONS §Privileged operations) |
| `RESEND_API_KEY` | **Secret** | staging, prod (local optional) | Application email |
| `RESEND_WEBHOOK_SECRET` | **Secret** | staging, prod | Webhook verification |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | Config | all | Sender identity |
| `EMAIL_PROVIDER` | Config | all | `resend` \| `mailpit` \| `console` \| `fake` |
| `EMAIL_ALLOWED_RECIPIENTS` | Config | non-prod | Comma-separated patterns; empty = block all except Mailpit |
| `CRON_SECRET` | **Secret** | staging, prod | Protects job routes (Vercel sends it as a Bearer token) |
| `INVITATION_TTL_HOURS` | Config | all | Default 168 |

Supabase SMTP credentials are entered in the **Supabase dashboard** (Auth → SMTP), not in the app's environment. `DATABASE_URL` is not needed by the app (it uses the Supabase client); it is only used locally by the CLI.

## 3. Local setup (to be implemented in Phase 3, step 1)

Prerequisites: Docker (installed), Node 22 LTS, pnpm (via `corepack enable`). The Supabase CLI is a project dev dependency (`npx supabase`), so no global install is needed.

```bash
pnpm install                 # install exact lockfile versions
pnpm db:start                # supabase start (Docker): Postgres, Auth, Storage, Studio, Mailpit
pnpm db:reset                # LOCAL ONLY: re-applies migrations + seed.sql
pnpm db:types                # regenerate src/lib/supabase/database.types.ts
cp .env.example .env.local   # fill local values from `npx supabase status`
pnpm dev                     # http://localhost:3000
pnpm test                    # unit; pnpm test:db (pgTAP); pnpm test:e2e (Playwright)
pnpm db:stop
```

Local URLs: Studio http://localhost:54323 · API http://localhost:54321 · Mailpit http://localhost:54324.

**Safety:** the `db:reset` script refuses to run unless the target is local (it checks that the project is not linked, or that `--local` is in effect). Remote resets are never scripted.

## 4. Data separation rules

No production data in local, CI or staging. Synthetic seeds only. Production database access is limited to the Product Owner and named operators; any access to production customer data by an AI agent needs explicit approval per occasion.
