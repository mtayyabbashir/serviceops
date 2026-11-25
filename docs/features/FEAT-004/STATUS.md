# FEAT-004: Status

| Field      | Value                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- |
| Stage      | 10: complete (review findings fixed)                                                     |
| Readiness  | Locally verified                                                                         |
| Branch     | `feat/FEAT-004-roles-permissions`                                                        |
| Migrations | `20261125132214_feat004_custom_roles.sql`, `20261125134303_feat004_review_hardening.sql` |

## Known limitations

- Assigning roles to people arrives with user management (FEAT-005); it must lock the role row (KI-04) and apply the same delegation rules.
- Role changes take effect on the next request (live RLS checks); there is no separate session invalidation, and none is needed.
- A Business Admin who also holds only branch-level grants of some permission can't put that permission in a custom role (by design, D4-9).
