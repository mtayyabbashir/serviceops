# FEAT-006: Status

| Field      | Value                                                                                   |
| ---------- | --------------------------------------------------------------------------------------- |
| Stage      | 8: independent review findings fixed                                                    |
| Readiness  | Locally verified (Mailpit only; no real email; not on staging)                          |
| Branch     | `feat/FEAT-006-invitations` (FEAT-007 now merged into main and merged here)             |
| Migrations | `20261125222409_feat006_invitations.sql`, `20261125222412_feat006_review_hardening.sql` |

## Known limitations

- Reconciliation of Auth accounts created by an acceptance that then failed (no membership after 24 h) is not built; such accounts are harmless (no tenant access) and the same invitation can be accepted again (`needs_setup` path).
- Suspended/deactivated members can't be re-invited; reactivation arrives with FEAT-005 (D6-8). Additional roles per person also arrive with FEAT-005 (D6-5).
- Expiry is marked by the daily outbox job on Vercel Hobby (D7-9); until then expired invitations are already refused and shown as expired.
- Hosting access logs may contain `/invite/<token>` paths (Vercel request logs are not filtered by the app). The token is single-use, expires within 7 days, rotates on resend and can be revoked.
- Audit labels for the new actions (`invitation.*`, `auth.invitation.account_created`, `auth.onboarding.password_set`) must be added to FEAT-009's label map when both are merged.
- Platform onboarding: done in FEAT-008b (`provision_tenant` creates the owner's invitation through a platform-only path; acceptance accepts a platform sender with an active grant, D8b-4).
- "Edit email & resend" for bounced addresses is not offered; revoke and invite the corrected address.
