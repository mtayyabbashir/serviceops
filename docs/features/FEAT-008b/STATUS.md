# FEAT-008b: Status

| Field      | Value                                                       |
| ---------- | ----------------------------------------------------------- |
| Stage      | 7: tested; Stage 8 independent review pending               |
| Readiness  | Locally verified (Mailpit only; no real email; not staging) |
| Branch     | `feat/FEAT-008b-onboarding-wizard`                          |
| Migrations | `20261125231524_feat008b_tenant_provisioning.sql`           |

## Known limitations

- The owner's email can't be corrected after onboarding (no "edit email & resend" for the platform; FEAT-006 has the same gap). Workaround today: none in the console; a later change can add revoke + re-invite to another address.
- The platform can't revoke an owner invitation from the console (it expires after the TTL; resending rotates the link).
- E2E-created businesses ("E2E Onboard …") accumulate in the local database (tenants can't be deleted: FKs are `restrict`); they don't affect other tests.
- Delivery hint in the directory shows the latest outbox status; webhook-driven states (delivered/bounced) need FEAT-007's Resend set-up (D-08).
- The wizard creates one branch and at most one service/resource; further set-up happens in the business's own settings, branches and catalogue screens.
