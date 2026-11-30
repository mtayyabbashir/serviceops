# Scheduled reports and visual analytics

Implemented daily, weekly and monthly report schedules at a user-selected local time and IANA timezone, branch filters, pause/resume/edit, dispatch history, atomic queue creation with retry keys, current role/branch/email verification at dispatch, and authenticated secure report links. Monthly recurrence uses days 1–28; daily covers the previous day, weekly the prior seven days, monthly the prior calendar month. Report dates are interpreted in Asia/Karachi. After missed executions, one due report is queued and the next occurrence is calculated from current time, not a backlog of emails.

Only the owner's current verified account email is supported. No raw financial data or CSV attachment is emailed; the recipient signs in to access/export the report with current permissions. A queued message is not proof of inbox delivery. The existing email outbox continues to enforce provider allowlists and suppression. No real emails were sent during verification.

## Worker setup (deployment gate)

The existing authenticated `/api/jobs/email-outbox` route now dispatches due report schedules before draining the outbox. It requires the existing CRON_SECRET bearer authorization. Current Vercel Hobby cron remains daily, so it cannot fulfill arbitrary minute-level delivery. Before enabling this feature for customer use, configure an approved minute-capable scheduler to call this existing endpoint every minute (for example Vercel Pro cron, or Supabase Cron + pg_net using Vault-managed endpoint and secret). Do not expose the secret in migration files, client code, logs or URLs. No plan change, external scheduler activation, DNS change or production deployment has been performed. Verify provider configuration and a controlled inbox receipt before production use. Delivery is best-effort, subject to worker timing, provider delays and retries.

## Visual analytics

Added accessible daily line charts with date inspection, ranked bar charts with Top 5/10/25, metric switching, complete period day axes, and permission-aware source selection. Charts reuse report aggregates with table/CSV fallback.

## Verification

Staging migration 20261130215652_analytics_report_schedules applied successfully. Synthetic authenticated SQL tests passed daily/weekly/monthly scheduling, pause/resume/edit, duplicate prevention, worker-only authorization, outsider isolation, atomic outbox creation and membership revocation; fixture and email records rolled back. Table RLS and RPC grants verified. Browser and template unit test files committed, execution pending CI.
