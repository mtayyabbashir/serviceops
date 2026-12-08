# Environments & Local Development (proposed)

## 1. Environment matrix

|               | Local                                                               | CI (automated tests)                                                        | Preview / Staging                                                                              | Production                                        |
| ------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| App           | `pnpm dev` (localhost:3000)                                         | GitHub Actions runner                                                       | Vercel Preview deployments (per PR) + a `staging` branch deployment                            | Vercel Production (custom domain)                 |
| Supabase      | Local stack via Supabase CLI + Docker                               | Local stack started in the CI job                                           | **Separate** Supabase project `serviceops-staging` (Free tier acceptable; it pauses when idle) | **Separate** project `serviceops-prod` on **Pro** |
| Data          | Synthetic `seed.sql`                                                | Synthetic, recreated each run                                               | Synthetic only                                                                                 | Real customer data                                |
| Auth email    | Mailpit (http://localhost:54324)                                    | Mailpit / FakeProvider                                                      | Resend SMTP with a non-production key                                                          | Resend SMTP, production key, verified domain      |
| App email     | Mailpit/Console provider                                            | FakeProvider                                                                | Resend with `EMAIL_ALLOWED_RECIPIENTS` allow-list                                              | Resend, no allow-list                             |
| Secrets       | `.env.local` (git-ignored, local keys printed by `supabase status`) | GitHub Actions secrets only where unavoidable (none needed for local stack) | Vercel _Preview_ env vars                                                                      | Vercel _Production_ env vars only                 |
| Redirect URLs | `http://localhost:3000/**`                                          | same                                                                        | Staging URL + preview pattern (staging project only)                                           | Exact production URLs only                        |

Preview deployments **never** receive production credentials: Vercel env vars are scoped per environment, and production keys exist only in "Production".

## 2. Environment variables

See [../.env.example](../.env.example). Summary:

| Variable                               | Exposure                | Environments                       | Purpose                                                                                      |
| -------------------------------------- | ----------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Public                  | all                                | Supabase project URL                                                                         |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public (safe with RLS)  | all                                | Client/server user-scoped access                                                             |
| `NEXT_PUBLIC_APP_URL`                  | Public                  | all                                | Absolute links, redirects                                                                    |
| `SUPABASE_SECRET_KEY`                  | **Secret, server-only** | all except CI unit tests           | Privileged admin operations (see PERMISSIONS §Privileged operations)                         |
| `RESEND_API_KEY`                       | **Secret**              | staging, prod (local optional)     | Application email                                                                            |
| `RESEND_WEBHOOK_SECRET`                | **Secret**              | staging, prod                      | `whsec_…` secret verifying `/api/webhooks/resend` (not set = 503)                            |
| `EMAIL_FROM`, `EMAIL_REPLY_TO`         | Config                  | all                                | Sender identity                                                                              |
| `EMAIL_PROVIDER`                       | Config                  | all                                | `resend` \| `mailpit` \| `console` \| `fake`                                                 |
| `EMAIL_ALLOWED_RECIPIENTS`             | Config                  | non-prod (and prod if wanted)      | For `resend`: addresses or `*@domain`; empty = nobody (worker refuses to run); `*` refused   |
| `EMAIL_ALLOW_ALL_RECIPIENTS`           | Config                  | production only                    | `true` = send to anyone (FEAT-007 D7-16); default `false`                                    |
| `MAILPIT_URL`                          | Config                  | local                              | Mailpit HTTP API for `EMAIL_PROVIDER=mailpit`; default `http://127.0.0.1:54324`              |
| `CRON_SECRET`                          | **Secret**              | staging, prod                      | 32+ chars; Bearer token Vercel Cron sends to `/api/jobs/email-outbox` (not set = 401)        |
| `INVITATION_TTL_HOURS`                 | Config                  | all                                | Default 168                                                                                  |
| `LOGIN_MAX_ATTEMPTS_PER_IP`            | Config                  | all                                | Sign-in attempts per IP per 15 min (default 100). The per-email limit is fixed at 5 failures |
| `AUTH_HASH_PEPPER`                     | **Secret**              | staging, prod (required on Vercel) | Keyed hashing of emails in rate-limit keys and audit metadata                                |

**Email outbox schedule (FEAT-007).** `vercel.json` schedules `/api/jobs/email-outbox` once a day (`17 3 * * *` UTC), because the Hobby plan allows only daily cron jobs. Code that queues an email also calls `deliverOutboxAfterResponse()` (Next.js `after()`, first caller: FEAT-006 invitations), so the daily run only picks up retries and leftovers; on Hobby a transient failure can therefore wait up to a day. On Vercel Pro, change the schedule to every minute (`* * * * *`). Local: call the route yourself, e.g. `curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/jobs/email-outbox`.

Supabase SMTP credentials are entered in the **Supabase dashboard** (Auth → SMTP), not in the app's environment. `DATABASE_URL` is not needed by the app (it uses the Supabase client); it is only used locally by the CLI.

## 3. Local setup

Prerequisites: Docker, Node 22 LTS (`.nvmrc`), pnpm via `corepack enable`. The Supabase CLI (3.1.0) is a project dev dependency, so no global install is needed.

```bash
pnpm install                 # exact lockfile versions (only supabase and esbuild may run install scripts)
pnpm db:start                # supabase start (Docker): Postgres, Auth, Storage, Studio, Mailpit
pnpm db:reset                # LOCAL ONLY: re-applies migrations + seed.sql (wrapper refuses remote flags)
pnpm db:types                # regenerate src/lib/supabase/database.types.ts (from FEAT-002)
cp .env.example .env.local   # from FEAT-002: fill local values from `pnpm db:status`
pnpm dev                     # http://localhost:3000
pnpm check                   # format, lint, typecheck, unit tests
pnpm test:db                 # pgTAP database tests (needs db:start)
pnpm env:local http://127.0.0.1:3100               # write .env.local from the running local stack
pnpm build && E2E_DOCKER_REUSE_HOST=1 pnpm test:e2e:docker   # Playwright in the CI image, signing in as seeded personas
pnpm test:e2e:docker --update-snapshots             # after an intentional visual change (review the diff)
pnpm baseline:compare        # shell regions vs the prototype baseline
pnpm db:stop
```

First platform admin in a fresh environment (one-time; refuses if one exists):

```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=<secret> APP_URL=https://<app> pnpm bootstrap:platform-admin --email you@example.com
```

The script asks you to type the project host back, grants the role, writes an audit event and emails a password-setup link. The new admin must enrol two-step verification at `/platform/security` on first sign-in.

Local URLs: Studio http://localhost:54323 · API http://localhost:54321 · Mailpit http://localhost:54324.

Notes:

- `supabase migration new <name>` waits for SQL on standard input when no terminal is attached (e.g. in scripts or agents). Run it with `</dev/null`, then write the file.
- Visual snapshots must be generated in the Playwright image (`test:e2e:docker`); snapshots from a desktop OS will differ in font rendering.
- E2E: Playwright starts `next start` on port 3100 with `EMAIL_PROVIDER=mailpit` and local-only `CRON_SECRET`/`RESEND_WEBHOOK_SECRET` (`tests/e2e/email-secrets.ts`). Outside CI it reuses a server already listening on 3100 (`reuseExistingServer`), and that server won't have these values, so stop anything on 3100 before a run.
- Local emails (password recovery, password-changed notices, and application emails sent by the outbox with `EMAIL_PROVIDER=mailpit`) are caught by **Mailpit** at http://localhost:54324; links point to the configured site URL (`http://localhost:3000`).
- Local auth settings in `supabase/config.toml` mirror production intent: sign-ups disabled (invitation-only), 10-character passwords, 15-minute access tokens, email confirmations, secure password change, TOTP MFA enabled.

### Local test logins (synthetic seed, local stack only)

All use the password `ServiceOps-local-1` (local-only; the seed never runs on staging or production). Emails use the reserved `.test` domain.

| Email                                                                 | Persona                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `platform@serviceops.test`                                            | Platform admin (needs MFA/aal2 for platform access)                                                     |
| `owner@elmwood.test`                                                  | Business Admin, Elmwood Dental Studio                                                                   |
| `reception@elmwood.test`                                              | Receptionist, Elmwood DHA Phase 5                                                                       |
| `provider@elmwood.test`                                               | Service Provider, Elmwood DHA Phase 5                                                                   |
| `booking@elmwood.test`                                                | Mobile Booking Agent, Elmwood DHA Phase 5                                                               |
| `suspended@elmwood.test`                                              | Suspended member of Elmwood                                                                             |
| `owner@aura.test`                                                     | Business Admin, Aura Skin & Wellness                                                                    |
| `multi@serviceops.test`                                               | Receptionist at Elmwood Gulberg **and** Cashier at Aura Johar Town                                      |
| `owner@momentum.test`                                                 | Business Admin, Momentum Physio (trial)                                                                 |
| `manager@elmwood.test`                                                | Branch Manager, Elmwood Gulberg (FEAT-010)                                                              |
| `recovery.*@elmwood.test` (4 accounts)                                | Receptionists reserved for automated password-recovery tests (their passwords change during runs)       |
| `platform.desktop@serviceops.test`, `platform.mobile@serviceops.test` | Platform admins reserved for automated console tests (their authenticators are removed before each run) |

## Staging (created 2026-11-25)

| Item              | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App               | https://serviceops-staging.vercel.app (Vercel project `serviceops-staging`, team `mtayyabbashir`, region `bom1`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Database/Auth     | Supabase project `serviceops-staging` (ref `sfdpoymrhynufnighqcr`), Mumbai `ap-south-1`, Free plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Data              | Synthetic only: Elmwood Dental Studio, Aura Skin & Wellness, Momentum Physio (from the prototype)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Logins            | The Product Owner's account (Business Admin, Elmwood). No published passwords; the staging seed is NOT `supabase/seed.sql` (that file refuses non-local databases)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Auth settings     | Invitation-only, 10-character passwords, 15-minute tokens, current password required to change it, TOTP enabled, redirects only to `/auth/confirm`, admin MFA required (D-07 default)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Env vars (Vercel) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_APP_URL`, `SUPABASE_SECRET_KEY` (sensitive), `AUTH_HASH_PEPPER` (sensitive), `ALLOW_STAGING_DEMO_USERS=true`; since 2026-12-08: `SERVICEOPS_MODULES=all`, `CRON_SECRET` (sensitive), `INTEGRATION_API_ENABLED=true`, `INTEGRATION_WEBHOOK_ENABLED=true`, `INTEGRATION_WEBHOOK_MASTER_KEY` (sensitive), `PORTAL_SIGNUP_ENABLED=true`, `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` (sensitive, send-only key `serviceops-staging-app` limited to btapinc.com), `RESEND_WEBHOOK_SECRET` (sensitive), `EMAIL_FROM=ServiceOps <no-reply@btapinc.com>`, `EMAIL_REPLY_TO=info@btapinc.com`, `EMAIL_ALLOWED_RECIPIENTS` (btapinc.com, resend.dev test addresses and the Product Owner's own address) |
| Migrations        | Applied through the Supabase Management API and recorded in `supabase_migrations.schema_migrations` (compatible with `supabase db push`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Deploys           | `pnpm deploy:staging` (`scripts/deploy-staging.sh`): deploys the committed HEAD from a clean export. Automatic deploys per push need the Vercel GitHub App on the repository                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Known staging limitations:

- **All modules on (2026-12-08).** Staging runs every optional module (`SERVICEOPS_MODULES=all`) so the whole product can be exercised; production stays on the pilot core until each module passes its lifecycle (D-15).
- **Email (verified 2026-12-08).** Supabase Auth mail (recovery and others) uses Resend SMTP from info@btapinc.com with the app's templates. The app's outbox sends through Resend; a synthetic message reached `delivered` and the Resend webhook (`/api/webhooks/resend`, events sent/delivered/delayed/bounced/complained/failed) recorded it. Only allow-listed recipients receive mail on staging.
- **Customer portal on (2026-12-08).** `private.app_settings.customer_portal_enabled = true` on staging after SEC-PORTAL-01 was fixed, and the Elmwood Dental Studio portal is enabled (`/portal/elmwood-dental`). Production keeps the default (off) until the Product Owner decides.
- **Background jobs.** Vercel Cron (Hobby) runs `/api/jobs/email-outbox` and `/api/jobs/integrations` once a day; user actions also deliver their email right after the response.
- **Not enabled (need paid providers):** WhatsApp (`WHATSAPP_ENABLED`), portal SMS phone verification (`PORTAL_SMS_ENABLED`), campaign email sending (`CAMPAIGN_EMAIL_ENABLED`, needs consent review before turning on).
- **Hobby plan.** The Vercel project is on the free Hobby plan: fine for evaluation, but not for commercial use (D-02).

## 4. Data separation rules

No production data in local, CI or staging. Synthetic seeds only. Production database access is limited to the Product Owner and named operators; any access to production customer data by an AI agent needs explicit approval per occasion.
