# FEAT-010: Status

| Field      | Value                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------- |
| Stage      | 8: independent review done, findings fixed                                                    |
| Readiness  | Locally verified (not staging verified)                                                       |
| Branch     | `feat/FEAT-010-settings-branches`                                                             |
| Migrations | `20261125182806_feat010_settings_branches.sql`, `20261125190827_feat010_review_hardening.sql` |

## Known limitations

- Branch directory and booking settings remain readable by every active member of the business through the API (FEAT-002 AC-002-03, D10-9); the Branches page itself is scoped by `branch.view`.
- Suspending a branch is immediate: branch-only staff lose access at the next request. Future bookings at that branch are not yet handled (bookings arrive in FEAT-011+; they must refuse suspended branches, BR-BK-01).
- Plan quotas on branches (Starter 1, Growth 3) are not enforced (prototype shows them for illustration; Wave 4).
- The prototype's "Filter branch" button is not ported (no global branch filter exists yet).
- Earlier tests 010/020/060 were updated deliberately for the new rules (direct branch writes revoked, `branch.view` added, permission count no longer hard-coded).
