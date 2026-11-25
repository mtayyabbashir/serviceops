# FEAT-003: Status

| Field      | Value                                                        |
| ---------- | ------------------------------------------------------------ |
| Stage      | 8: independent review in progress                            |
| Readiness  | Locally verified                                             |
| Branch     | `feat/FEAT-003-authentication` (stacked on FEAT-002 / PR #2) |
| Migrations | `…_feat003_auth_rpcs.sql`                                    |

## Known limitations

- Email address change is not exposed in the UI yet (an administrator flow comes with user management, FEAT-005).
- The admin MFA gate protects pages. High-privilege **actions** added in FEAT-004/005/006 must also require `aal2` server-side and in RLS when enforcement is on (recorded as a requirement).
- MFA recovery is administrator-assisted (reset factors), arriving in FEAT-005.
- Supabase's own sign-in rate limits (per IP) also apply. For production, review them with the Resend SMTP configuration.
