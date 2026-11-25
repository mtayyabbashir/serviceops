# FEAT-003: Status

| Field      | Value                                                        |
| ---------- | ------------------------------------------------------------ |
| Stage      | 10: complete (review findings fixed)                         |
| Readiness  | Locally verified (including review fixes)                    |
| Branch     | `feat/FEAT-003-authentication` (stacked on FEAT-002 / PR #2) |
| Migrations | `…_feat003_auth_rpcs.sql`                                    |

## Known limitations

- Email address change is not exposed in the UI yet (an administrator flow comes with user management, FEAT-005).
- High-privilege permissions already require an `aal2` session in the database while admin MFA is required (D-07). New RPCs must use the existing helpers so this applies automatically.
- MFA recovery is administrator-assisted (reset factors), arriving in FEAT-005.
- Supabase Auth's own rate limits see the server's IP for all users (R-14). Size them for production in the Supabase dashboard (DEPLOYMENT checklist).
