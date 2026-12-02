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

## 2026-12-02 staging recovery usability correction

- Custom SMTP and the recovery template delivered an email on staging; an eight-digit email code exposed a six-digit-only validation defect.
- Accept complete six- or eight-digit email codes. The authenticator remains six-digit. Email-link and code verification are alternative methods; the code is required when using its form.
- Return explicit throttling guidance for both IP and address counters, which are independent of account existence. Keep the existing security limits and asynchronous, non-enumerating email request.
- Disable the confirmation submit button while pending, explain MFA after email verification, and offer secure continuation or a fresh request on used/expired recovery links.
- Regression cases added to unit and Playwright suites. CI and live acceptance remain pending.

### Staging UX follow-up

- Match the hosted six-digit OTP configuration in the UI and server schema; reject eight-digit input.
- Dedicated hourly limit screen hides all code and resend controls, gives an absolute retry countdown and enables retry at the next fixed hour boundary.
- Normal recovery shows a one-minute countdown with a disabled resend button. Server-side minute-bucket reservation and the existing Supabase rolling send frequency protect delivery; rapid retries do not consume another hourly email slot.
- Tests cover six-digit validation, countdown formatting, hourly lockout and resend timer. No schema or provider configuration changes.
