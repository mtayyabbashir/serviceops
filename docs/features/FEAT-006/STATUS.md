# FEAT-006: Status

| Field      | Value                                                                               |
| ---------- | ----------------------------------------------------------------------------------- |
| Stage      | 7: tested; Stage 8 independent review pending                                       |
| Readiness  | Locally verified (Mailpit only; no real email; not on staging)                      |
| Branch     | `feat/FEAT-006-invitations` (based on the unmerged FEAT-007 branch, D6-14)          |
| Migrations | `20261125185401_feat006_invitations.sql` (after `…183746_feat007_review_hardening`) |

## Known limitations

- Reconciliation of Auth accounts created by an acceptance that then failed (no membership after 24 h) is not built; such accounts are harmless (no tenant access) and the same invitation can be accepted again (`needs_setup` path).
- Suspended/deactivated members can't be re-invited; reactivation arrives with FEAT-005 (D6-8). Additional roles per person also arrive with FEAT-005 (D6-5).
- Expiry is marked by the daily outbox job on Vercel Hobby (D7-9); until then expired invitations are already refused and shown as expired.
- Hosting access logs may contain `/invite/<token>` paths (Vercel request logs are not filtered by the app). The token is single-use and expires.
- Platform onboarding (FEAT-008b) must create the owner's `business_admin` invitation through a platform-only path; `create_invitation` requires a tenant member with `user.invite`.
- "Edit email & resend" for bounced addresses is not offered; revoke and invite the corrected address.
