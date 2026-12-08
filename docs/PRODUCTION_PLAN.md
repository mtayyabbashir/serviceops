# Production plan (budget: USD 0)

Status 2026-12-08: engineering for the pilot is done and deployed to staging (82 migrations). Production does not exist yet. Creating it needs Product Owner approval (AGENTS.md). This page lists what a USD 0 production can and cannot be, and the steps.

## Provider terms that decide the plan (checked 2026-12-08)

| Provider                | Free tier for a paying business?                                                                                                                                                                                                                | Consequence                                                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel Hobby            | **No.** Hobby is for non-commercial personal use; commercial use needs Pro or Enterprise ([fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines)).                                                                           | Staging for testing may stay on Hobby. Production on Vercel needs Pro (USD 20/month per seat).                                                                      |
| Netlify Free            | **Yes**, within usage limits ([free plan announcement](https://www.netlify.com/blog/introducing-netlify-free-plan/)); supports Next.js 16 ([changelog](https://www.netlify.com/changelog/next-js-16-deploy-on-netlify/)).                       | A USD 0 option. Needs a migration: build and environment setup, replacing the Vercel Cron call to the email worker with a Netlify scheduled function, full re-test. |
| Cloudflare Workers Free | Not suitable: 10 ms CPU per request and 100,000 requests a day ([limits](https://developers.cloudflare.com/workers/platform/limits/)).                                                                                                          | Server-rendered pages would exceed the CPU limit.                                                                                                                   |
| Supabase Free           | Usable, with gaps: no managed backups, project pauses after a week without activity, 0.5 GB database, two active projects ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [pricing](https://supabase.com/pricing)). | Backups replaced by the encrypted daily backup workflow (`docs/operations-runbook.md`). Leaked-password protection (SEC-INFRA-02) stays unavailable.                |
| Resend Free             | 3,000 emails a month ([pricing](https://resend.com/pricing)).                                                                                                                                                                                   | Enough for invitations and password resets in a pilot. Needs a sending domain with DNS records (D-08).                                                              |

Two active free Supabase projects means staging and production can both be free, and nothing else.

## Decision needed (Product Owner)

1. **Web hosting for production:**
   - **A. Netlify Free (USD 0):** about a day of engineering plus a full re-test; the Product Owner creates the Netlify account and connects the repository.
   - **B. Vercel Pro (USD 20/month):** no engineering; same platform as staging.
2. **Accept the Supabase Free gaps in writing:** 24-hour recovery point from the backup workflow (not point-in-time), no leaked-password check, 0.5 GB limit (monitor), pause risk if the business stops using the app for a week.
3. **Email:** Resend account and DNS records for the sending domain (D-08).

## Steps once approved

1. Product Owner creates the production Supabase project (Free, region closest to Lahore) and the hosting project, and adds the secrets in their dashboards (never in chat or the repository).
2. Apply all migrations to production with the same Management API process as staging; check that versions match the repository.
3. Set production environment variables (`.env.example`): Supabase URL and keys, `AUTH_HASH_PEPPER`, `CRON_SECRET`, email settings with the production allow-list off only after D-08 is verified, `ADMIN_MFA_ENFORCEMENT=on`. Keep `ALLOW_STAGING_DEMO_USERS` unset and `demo_provisioning_enabled` false.
4. Bootstrap the platform administrator (`scripts/bootstrap-platform-admin.mjs`), enrol TOTP, provision the pilot business from the Platform Console.
5. Configure the backup workflow secrets (`BACKUP_DB_URL`, `BACKUP_AGE_RECIPIENT`), run it once, and restore that backup into a temporary free project as the hosted drill (`scripts/restore-db.sh`).
6. Smoke test: sign in, a booking, a payment, a refund with TOTP, sign-out. Then hand over to the pilot business.

Prerequisite before step 1: the pilot checklist (`docs/PILOT_ACCEPTANCE.md`) passes on staging.
