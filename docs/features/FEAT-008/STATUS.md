# FEAT-008a: Status

| Field      | Value                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------- |
| Stage      | 10: complete (review findings fixed)                                                         |
| Readiness  | Locally verified                                                                             |
| Branch     | `feat/FEAT-008-platform-console`                                                             |
| Migrations | `20261125174855_feat008_platform_console.sql`, `20261125180709_feat008_review_hardening.sql` |

## Known limitations

- The "Onboard new business" wizard is FEAT-008b (see docs/features/FEAT-008b).
- Adding or revoking further platform admins, and resetting a platform admin's lost authenticator, are not in the console yet (operator SQL with audit until then).
- Removing a factor directly through the Supabase Auth API (bypassing the app) is still possible for the admin's own aal2 session; the database then refuses platform access until a factor exists again (D8-7).
