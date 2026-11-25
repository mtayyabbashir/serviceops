# FEAT-003: Implementation Plan

## 3a: Sessions, login, protected routes

- [x] Supabase SSR clients (server, server-only admin); browser client removed (httpOnly cookies)
- [x] proxy.ts: session refresh (getClaims), /app gate, nonce CSP, last-workspace hint, x-pathname
- [x] Login/logout actions; safe next redirect; failed-attempt limits; auth audit (email hashed)
- [x] RPCs my_workspaces / my_permissions / record_audit_event / rate_limit_count + pgTAP
- [x] Workspace from memberships; choose-business; account-unavailable; auth-error; no-access page; user menu
- [x] E2E against a real local stack; CI e2e job starts Supabase

## 3b: Password recovery

- [x] Forgot password (identical response), recovery template (link + code), password-changed notice
- [x] /auth/confirm GET-confirm / POST-verify; reset page requires recent recovery; others signed out
- [x] Mailpit-based E2E (link, code, single-use, scanner GET, session revocation, httpOnly cookies)

## 3c: Profile, change password, MFA

- [x] Profile (name, phone); change password (current password required; others signed out)
- [x] TOTP enrolment (QR + key), removal, second sign-in step, admin MFA gate (D-07, default on)
- [x] Unit tests (gate, policy), E2E (enrolment, challenge, wrong codes, removal, password change)
- [x] Manual check with enforcement on (admin held on setup page; receptionist unaffected)
- [x] Independent review (Stage 8): 3 blockers, 4 majors, 5 minors, all fixed; regression tests replay each attack
