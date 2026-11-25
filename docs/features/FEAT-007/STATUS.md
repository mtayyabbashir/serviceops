# FEAT-007: Status

| Field      | Value                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- |
| Stage      | 8: independent review findings fixed                                                     |
| Readiness  | Locally verified (no real email sent; Resend not configured)                             |
| Branch     | `feat/FEAT-007-email-platform` (based on the unmerged FEAT-008a branch)                  |
| Migrations | `20261125180720_feat007_email_outbox.sql`, `20261125183746_feat007_review_hardening.sql` |

## Known limitations

- Vercel Hobby: the worker cron runs daily (D7-9). Retries after a temporary failure can wait until the next run unless another request triggers `deliverOutboxAfterResponse()`. Every minute needs Pro (D-02).
- Resend domain (`notify.btapinc.com`, D-08), API key and webhook are not set up; staging keeps `EMAIL_PROVIDER=console`. Production needs `EMAIL_ALLOW_ALL_RECIPIENTS=true` explicitly (D7-16).
- Supabase Auth emails still use the built-in sender until custom SMTP is configured in the dashboard (Product Owner action).
- No screen shows delivery status yet (FEAT-006); suppressions can be lifted only with SQL (`lifted_at`) until an admin screen exists; the admin-alert email is deferred (D7-8).
- Hard-bounce detection relies on Resend's `data.bounce.type` (`Transient` does not suppress); confirm against a live `bounced@resend.dev` test on staging.
- A message whose send was interrupted and that is found more than 23 h later is failed, not resent (D7-15); on Hobby this can happen if a worker dies mid-send and no other request drains the outbox that day. The audit event `email.delivery.failed` with reason `lease_expired_unknown` identifies these.
