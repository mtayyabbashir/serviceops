# Deployment, GitHub & CI/CD (proposed)

See the [release handover](RELEASE_HANDOVER.md) for current provider and CI evidence and the [operations runbook](operations-runbook.md) for release, restore, and incident procedures.

## 1. Branching

`main` must be protected and deployable. Work happens on `feat/FEAT-xxx-short-name`, `fix/…` and `chore/…` branches, delivered as pull requests with required checks and one approving review (the Product Owner, or an independent reviewer agent plus the Product Owner for security-sensitive changes). Squash merge, Conventional Commits. No force pushes to `main`.

## 2. GitHub repository settings (manual, Product Owner)

1. Create a **private** repository (e.g. `serviceops`), and push this repo once it's approved.
2. Settings → Branches → rule for `main`: require PR, 1 approval, required status checks (`ci / quality`, `ci / db`, `ci / e2e`, `security / gitleaks`, `security / codeql`, `security / audit`), dismiss stale approvals, block force pushes and deletions.
3. Settings → Code security: enable Dependabot alerts + security updates, secret scanning + push protection, CodeQL default setup.
4. Actions → General: workflow permissions "Read repository contents"; require approval for workflows from outside collaborators.

## 3. CI pipeline (GitHub Actions, built in Phase 3)

| Job        | Steps                                                                                                                                                                     | Blocks merge |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `quality`  | `pnpm install --frozen-lockfile`, Prettier check, ESLint, `tsc --noEmit`, Vitest (unit, coverage), `next build`                                                           | yes          |
| `db`       | Start the Supabase local stack (Docker on runner), apply migrations from scratch, `supabase test db` (pgTAP: schema, RLS, RPC), check that generated types are up to date | yes          |
| `e2e`      | Build + start app against the local stack, Playwright (auth, invitation, RBAC, visual regression vs baseline), with Mailpit for email assertions                          | yes          |
| `gitleaks` | Secret scan of the diff/history                                                                                                                                           | yes          |
| `codeql`   | JS/TS static analysis (security-extended). No dashboard upload (private repos need paid GitHub Code Security); the job fails on any finding and attaches the SARIF report | yes          |
| `audit`    | `pnpm audit --prod --audit-level=high`                                                                                                                                    | yes          |
| Dependabot | Weekly npm + actions updates                                                                                                                                              | —            |

Workflow hardening: `permissions: contents: read` by default; third-party actions pinned to a commit SHA; no secrets needed for PR jobs (the local stack uses generated local keys); `pull_request` (not `pull_request_target`) for untrusted code.

## 4. Vercel

| Setting              | Value                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan                 | **Pro** for production (Hobby is limited to non-commercial use under Vercel's terms)                                                                                            |
| Git integration      | Preview deployments for PRs; **production deploys only from `main`**                                                                                                            |
| Production promotion | Recommended: disable auto-assigning production domains (keep "staged" production deployments) and promote manually after smoke tests, which gives a Product Owner approval gate |
| Env vars             | Scoped: Preview → staging Supabase/Resend; Production → prod only                                                                                                               |
| Functions region     | Closest to the Supabase region. Supabase **Mumbai (`ap-south-1`)** (D-03); Vercel functions `bom1`                                                                              |
| Cron                 | `vercel.json` crons: email outbox and integration workers (daily at 08:17 and 09:17 PKT)                                                                                        |
| Security             | Deployment Protection on previews (Vercel Authentication)                                                                                                                       |

## 5. Release procedure (production)

1. All checks green on `main`; CHANGELOG updated; release notes list migrations.
2. Readiness: confirm the latest backup (Supabase daily backup on Pro; on Free, the encrypted `backup` workflow run, see the operations runbook) and take a manual logical dump (`scripts/backup-db.sh`) for risky migrations.
3. Migrations: `supabase db push` to **staging**, then smoke test, then to **production** (operator-run, with Product Owner approval; never `db reset` remotely). Migrations are backward compatible with the currently deployed app (expand → migrate → contract).
4. Deploy: promote the staged Vercel deployment.
5. Smoke tests: login, invitation dry run to a test address, booking read, error rates.
6. Monitor 30–60 min (Vercel logs, Supabase logs, Resend dashboard).
7. Rollback: Vercel instant rollback for app code. **Database changes are not rolled back by Vercel**; use a forward-fix migration, or restore from backup as a last resort (see the operations runbook).

## 6. Product Owner setup checklist (after approval; I will give click-by-click steps when we get there)

GitHub private repo + protections · Supabase: staging + production projects, region, API keys (publishable/secret), Auth settings (AUTHENTICATION §8), SMTP → Resend · Resend: account, domain `notify.<domain>` + DNS records, API keys per environment (sending-only), webhook endpoint + secret · Vercel: project linked to GitHub, Pro plan, env vars, domain · Bootstrap the first platform admin with `pnpm bootstrap:platform-admin` (AUTHENTICATION §7, ENVIRONMENTS §3) · Set `AUTH_HASH_PEPPER` (32+ random characters) per environment · Size Supabase Auth rate limits for server-side traffic (R-14); staging values (2026-12-08): token verifications 15 per 5 min, OTP sends 10 per hour, anonymous sign-ins 10 per hour (RELEASE_HANDOVER SEC-AUTH-01) · Confirm `private.app_settings.admin_mfa_required` is `true` (default) and `customer_portal_enabled` is `false` (default; SEC-PORTAL-01) · Leave `SERVICEOPS_MODULES` unset or `pilot` (D-15); enable an optional module only after it passes the full lifecycle.
