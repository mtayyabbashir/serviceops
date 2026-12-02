# ServiceOps Operations Runbook

This runbook covers the existing staging environment and the proposed dedicated production environment. Record the exact commit, corresponding CI runs, migration versions, deployment IDs, operators and timestamps in the release record. Record approvals and provider verification there as well. Keep credentials, customer data, signed URLs and backup contents out of the release record.

## Environments and access

| Environment          | Application                                                                  | Database and data                                                                             |
| -------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Local or CI          | Local Next.js and Mailpit                                                    | Disposable local Supabase and synthetic seed data                                             |
| Staging              | `https://serviceops-staging.vercel.app`, Vercel project `serviceops-staging` | Supabase `sfdpoymrhynufnighqcr`, Mumbai; synthetic acceptance fixtures                        |
| Production, proposed | `serviceops.btapinc.com`, Vercel project `serviceops-production`             | Separate Supabase project `serviceops-prod`, Auth, database, Storage and provider credentials |

Use named operators with MFA on provider accounts and grant permissions per environment. Keep the GitHub repository private. Verify that `main` requires an approved PR, the CI and security checks documented in [DEPLOYMENT.md](DEPLOYMENT.md), and stale-review dismissal, and blocks force pushes and deletion. GitHub reported `main` unprotected on 2026-12-02. An eligible GitHub plan and branch-rule configuration are needed to enforce those controls. Reserve billing changes, production cutover, public DNS changes and real customer onboarding for explicit Product Owner approval.

## Release and rollback

1. Verify the release SHA, independent review, complete CI, approved visual references and security and performance acceptance. Review every skipped test and link evidence. Keep an exact deployment and schema inventory.
2. Compare `supabase migration list` results for the explicitly selected staging project to the repository migration list. Review any mismatch and the pending SQL before proceeding. Check the previous deployment against the pending schema. If a migration builds indexes on populated tables, measure the lock duration on a representative copy.
3. Deploy a protected preview of the verified commit and run the acceptance journeys against synthetic data. `pnpm deploy:staging` assigns the canonical staging domain, so reserve it for the approved staging cutover. Record the prior deployment ID before cutover.
4. Review the preview result and apply only the reviewed forward migrations to the intended staging project. Reconfirm hosted migration history and verify the schema, Auth, workers and rollback access. Complete staging acceptance before the canonical staging cutover.
5. After production infrastructure approval, check production backup freshness, apply the approved release migrations to the dedicated database and stage a production deployment with no domain assignment. Run production smoke tests against authorized test fixtures. Promote the same staged deployment after approval and monitor application errors, database errors, mail activity and worker throughput.
6. For application rollback, restore the recorded previous compatible deployment in Vercel and recheck authentication, read paths and workers. Recover schema for ordinary incidents with a reviewed forward migration. For data loss, restore into an isolated project, verify consistency and then coordinate cutover. Keep the prior project available pending verification and approval.

## Configuration

The runtime parsers in `src/lib/env/` and provider modules define the application contracts. Validate environment variable names, presence and scope without logging values. Use distinct values per environment.

| Capability                   | Required configuration and verification                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application and identity     | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_APP_URL`, server-only `SUPABASE_SECRET_KEY`, and `AUTH_HASH_PEPPER` with at least 32 characters. Review optional `INVITATION_TTL_HOURS` and `LOGIN_MAX_ATTEMPTS_PER_IP`.                                                                                                                                                       |
| Supabase Auth mail           | Configure provider SMTP and approved sender in Supabase Auth. Verify application Site URL, explicit recovery redirect URLs, six-digit OTP, recovery template and notification template, password policy, leaked-password protection, token expiry, refresh rotation and TOTP MFA. Test only an authorized recipient.                                                                                            |
| Application mail             | Choose `EMAIL_PROVIDER` explicitly. Resend uses `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_FROM` and optional `EMAIL_REPLY_TO`. Set exact authorized staging addresses in `EMAIL_ALLOWED_RECIPIENTS` and keep `EMAIL_ALLOW_ALL_RECIPIENTS=false` on staging and previews. This policy applies to application email. Supabase Auth mail uses the provider settings above.                                 |
| Job execution                | Set a separate `CRON_SECRET` per environment. Committed Vercel schedules call the email/outbox and integration workers once daily. Verify invocation results, expired leases, queue age and the intended production cadence before enabling time-sensitive delivery. Verify database cron jobs for workflow, support and billing independently.                                                                 |
| Optional integrations        | Keep `CAMPAIGN_EMAIL_ENABLED`, `INTEGRATION_API_ENABLED`, `INTEGRATION_WEBHOOK_ENABLED`, `PORTAL_SIGNUP_ENABLED`, `PORTAL_SMS_ENABLED` and `WHATSAPP_ENABLED` disabled until their relevant reviews, verification and approvals are complete. Follow [INTEGRATIONS_API.md](INTEGRATIONS_API.md), [WhatsApp configuration](features/FEAT-024/STATUS.md) and [portal configuration](features/FEAT-027/STATUS.md). |
| Production account bootstrap | Leave `ALLOW_STAGING_DEMO_USERS` disabled. Omit synthetic seeds. After approval, supply `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `APP_URL` from the operator’s secure environment and use `pnpm bootstrap:platform-admin --email <approved-recipient>`. The script checks the project hostname and audits the grant. Verify that the named operator completes password setup and TOTP enrollment.              |

The portal uses staff-reviewed receipt submissions and records payments after reconciliation. SaaS subscriptions use manual settlement. WhatsApp needs Meta registration, templates, consent and scheduler verification, and the adapter supports one configured tenant per environment.

## Backup and restoration

The proposed production objectives are 24-hour RPO and four-hour RTO. The existing design assumes Supabase Pro daily database backups with seven-day retention. Verify the actual backup history, retention and restore permissions before launch. Store separately managed encrypted backups for Storage objects if the application stores any, and maintain independent recovery procedures for credential and project configuration. Supabase database backups cover database records and Storage metadata. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups)

### Disposable local drill

Run from the repository with the pinned local Supabase stack started and seeded. The database CI job runs the drill after the release concurrency test to include appointments, invoices, payments, refunds and stock movements in the exercise.

```bash
SERVICEOPS_DISPOSABLE_DB=1 node scripts/test-release-restore.mjs
```

The script requires the local Docker socket, the ServiceOps Supabase database container, loopback PostgreSQL and the development database marker. It dumps to a private directory inside the container, restores into a uniquely named empty database, checks representative row counts and fingerprints, reconciles invoice and stock ledgers, and verifies tenant-filtered customer access and the inventory history index. It reports database row counts, archive size and dump and restore durations. It removes its archive and target database at completion. Use the exact CI or local output as evidence.

This drill uses the source cluster’s roles and versions and excludes the pg_cron extension and job data. Hosted recovery testing covers managed snapshots or PITR, provider configuration, Storage objects, custom-role credentials, DNS cutover and elapsed service recovery time.

### Hosted recovery exercise

1. Capture the incident timeline and latest known-good recovery point. Pause writes and queue processing where needed. Keep outbound providers disabled in the restore target to prevent duplicate delivery or reminders.
2. Restore a recent backup to a separately authorized disposable Supabase project. Plan time for recovery, verify the target project reference and check which roles, settings and object data need independent restoration.
3. Verify migration history and build compatibility. Compare representative tenant records, counts, accounting and inventory totals, authorization, authentication and file availability. Verify the backup's age and record elapsed time to working service against the RPO and RTO.
4. Reconcile any writing or external events after the recovery point and check queue idempotency before activating workers. For an incident cutover, get Product Owner approval, configure the verified application to use the recovered project, run smoke tests, monitor the result and retain the previous project until the incident closes.

## Monitoring and incident response

- Review application error rates and latency, database resource usage, backup freshness, authentication and invite delivery, scheduled job failures, backlog age and provider delivery. Assign an operator and escalation contact for each alert. Test that alerts reach a named operator before launch.
- During an incident, record timestamps, affected environments, scope and change history. Keep evidence in restricted incident storage. Disable affected integrations or pause writes if needed to protect data. Preserve audit evidence and coordinate restoration or rollback.
- For suspected credential compromise, revoke and rotate the affected credential at its provider, update only the intended environment bindings, redeploy as needed and verify the old credential is rejected. Review related sessions, signing keys and logs. The integration webhook master key requires coordinated rotation of per-hook secrets.
- Escalate possible customer or healthcare data exposure to the Product Owner and counsel for contractual and legal decisions. Record the resolution, affected release version and verification that service resumed.
- Review backup status, dependency advisories, privileged access, cron delivery, incident contacts, data retention and alert ownership on the agreed operations schedule. Repeat the hosted restoration exercise after major database or infrastructure changes.
