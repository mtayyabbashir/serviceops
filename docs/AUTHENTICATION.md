# Authentication & Identity (FEAT-003, FEAT-008), proposed

Supabase Auth is the only identity provider and password store. The application never stores, sees after submission, logs or emails passwords.

Platform facts this design relies on were checked against official documentation on 2026-11-25 (search-summary level; re-confirm during implementation): `@supabase/ssr` with cookie `getAll`/`setAll`; Next.js 16 `proxy.ts` (Node runtime); `getClaims()` validates the JWT locally and `getUser()` detects server-revoked sessions; default access token lifetime 3600 s; email link/OTP expiry is a single project setting (default 1 h); bans do not revoke already-issued access tokens; TOTP MFA is free.

## 1. Screens (new, in the existing visual language)

All auth pages use one **AuthShell** layout derived from the prototype: navy panel (`--navy`) with the ServiceOps logo mark and tagline on the left (hidden under 900 px), white card (`--radius: 14px`, `--shadow`) on the right, teal primary buttons (`--primary`), the same field, label, toast and badge styles. They work at 390 px and above, labels are explicit, errors are linked via `aria-describedby`, focus moves to the first error, and every button has a loading state.

| Screen                                 | Route                            | Contents                                                                              | States                                                                                                                                                                                            |
| -------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login                                  | `/login`                         | Email, password with show/hide toggle, "Forgot password?", Sign in                    | loading; generic error _"Email or password is incorrect"_; rate limited _"Too many attempts, try again in a few minutes"_; banner from `?reason=` (session expired, signed out, password changed) |
| MFA challenge                          | `/login/mfa`                     | 6-digit TOTP code, "Use another method" (recovery: contact admin)                     | invalid code; too many attempts                                                                                                                                                                   |
| Forgot password                        | `/forgot-password`               | Email, Send link                                                                      | **Always** shows _"If an account exists for that email, we've sent a link"_                                                                                                                       |
| Reset password                         | `/reset-password`                | New password + confirm, strength hints, policy list                                   | link invalid/expired → offer a new link; success → signed in, redirected                                                                                                                          |
| Accept invitation                      | `/invite/[token]`                | Organization, role, inviter, masked email, **Accept** button (POST)                   | see [USER_ONBOARDING.md](USER_ONBOARDING.md)                                                                                                                                                      |
| Set password                           | `/onboarding/password`           | First name, last name, password + confirm                                             | after invitation acceptance                                                                                                                                                                       |
| Invitation expired / invalid / revoked | `/invite/[token]` states         | Explanation and "Ask your administrator to resend"                                    | no detail about whether the email exists                                                                                                                                                          |
| Choose organization                    | `/select-organization`           | Cards of the user's active memberships                                                | shown when the user has more than one                                                                                                                                                             |
| Account suspended / deactivated        | `/account/unavailable`           | Neutral message, contact the business admin, Sign out                                 | per-tenant (the user may still use other tenants)                                                                                                                                                 |
| Unauthorized                           | `/403` (rendered in place)       | "You don't have access to this page" + back to overview                               |                                                                                                                                                                                                   |
| Session expired                        | `/login?reason=expired`          | Banner on the login page                                                              |                                                                                                                                                                                                   |
| Auth error                             | `/auth/error`                    | Generic error + request ID                                                            |                                                                                                                                                                                                   |
| My profile                             | `/app/[tenant]/profile`          | Name, phone, email (change triggers Supabase email-change confirmation), MFA status   | replaces prototype SCR-36                                                                                                                                                                         |
| Change password                        | `/app/[tenant]/profile/security` | Current password, new + confirm; MFA enrol/unenrol                                    | re-authentication required                                                                                                                                                                        |
| Logout                                 | user menu → POST `/auth/signout` | Ends the session (`scope: 'local'`); "Sign out everywhere" option (`scope: 'global'`) |                                                                                                                                                                                                   |

There is **no public sign-up page**. Public sign-ups are disabled in Supabase (`enable_signup = false` for email; invitation acceptance creates users server-side). A customer self-service portal (prototype SCR-32–35) is deferred to decision D-05.

## 2. Login flow

```mermaid
sequenceDiagram
  participant U as User
  participant A as Server Action login()
  participant RL as rate limiter
  participant SB as Supabase Auth
  U->>A: email, password, next
  A->>RL: check ip+email (5/15 min) and ip (30/15 min)
  RL-->>A: allowed
  A->>SB: signInWithPassword
  SB-->>A: session or error
  alt MFA factor enrolled (aal1 → aal2 needed)
    A-->>U: redirect /login/mfa
  else success
    A->>A: audit auth.login.success, resolve memberships
    A-->>U: redirect to safe next or landing
  else failure
    A->>A: audit auth.login.failure (email hashed)
    A-->>U: generic error
  end
```

- **Safe redirect:** `next` must be a relative path starting with `/app/` or `/platform/`, with no `//`, backslash or scheme; anything else falls back to the landing page. The landing page is the last-used active tenant, else the organization picker, else `/account/unavailable`.
- **Brute force:** application limiter as above, plus Supabase Auth's built-in rate limits; failures are audited. Accounts are not locked (lockout enables denial of service).
- **Enumeration:** identical messages and similar timing for unknown email and wrong password; forgot-password always gives the same response.

## 3. Sessions

| Concern              | Design                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storage              | `@supabase/ssr` httpOnly, `Secure`, `SameSite=Lax` cookies; no tokens in `localStorage`                                                                                                                                                                                                                  |
| Refresh              | `proxy.ts` calls `getClaims()` on every matched request (official pattern), refreshing cookies                                                                                                                                                                                                           |
| Route protection     | `proxy.ts` redirects unauthenticated users away from `/app` and `/platform`; **every** Server Component, Server Action and Route Handler re-checks identity itself, and RLS re-checks data access                                                                                                        |
| Sensitive operations | (invite, role change, status change, password change, exports, platform) call `getUser()` (server round-trip, detects revoked sessions) and, for platform/admin, require `aal2`                                                                                                                          |
| Lifetime             | Access token **15 min** (proposed; default 60), refresh token rotation on. Inactivity timeout: 12 h; time-box: 7 days for staff, 24 h for platform admins (Supabase session settings; check plan availability)                                                                                           |
| Revocation           | Suspending/deactivating a membership blocks data access **immediately** through live RLS checks. Deactivating the _whole_ user also bans the user and signs out all sessions with the admin API, so refresh fails; the remaining access token expires within ≤ 15 min and grants no data in the meantime |
| CSRF                 | Server Actions are POST with Next.js origin checks; cookies `SameSite=Lax`; Route Handlers that mutate check `Origin`                                                                                                                                                                                    |
| Logout               | POST only; clears cookies; audit `auth.logout`                                                                                                                                                                                                                                                           |

## 4. Password recovery

1. `/forgot-password` → Server Action → rate limit (3/hour per email, 10/hour per IP) → `resetPasswordForEmail(email, { redirectTo: APP_URL + '/auth/confirm?next=/reset-password' })`.
2. Supabase sends the **recovery template** through Resend SMTP. The template link uses `{{ .TokenHash }}`: `/auth/confirm?token_hash=…&type=recovery&next=/reset-password`.
3. **Link scanners:** `/auth/confirm` on GET renders a "Continue" button; only the POST calls `verifyOtp`, so automated link-openers do not consume the token. The email also contains the 6-digit `{{ .Token }}` code as a fallback.
4. On success the user has a recovery session and sets a new password (policy enforced by Supabase config **and** Zod). Other sessions are signed out; confirmation email _"Your password was changed"_ (security notice); audit `auth.password.reset`.
5. Link lifetime: the project-wide email OTP expiry. Proposed **1 hour** (default).

## 5. Password policy

Minimum length 10 (Supabase setting + client hint), must not equal the email, leaked-password protection enabled if the plan supports it (check during setup), no composition rules beyond Supabase's options, no periodic forced rotation. Matches OWASP ASVS V2 / NIST SP 800-63B.

## 6. MFA (TOTP)

| Who             | Requirement                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Platform admins | **Mandatory** from day one; platform routes and `private.is_platform_admin()` require `aal2`                                     |
| Business Admins | **Recommended mandatory before production** (decision D-07): enforce via `aal2` check for permissions marked `is_high_privilege` |
| Other staff     | Optional, encouraged                                                                                                             |

Enrolment in Profile → Security (QR + secret, verify a code). Recovery: there are no self-service recovery codes at first. A Business Admin (or platform admin for owners) can reset a member's factors through an audited admin action after verifying identity out of band. Supabase MFA supports multiple factors; users are encouraged to enrol two devices.

### Enforcement model (implemented, after the FEAT-003 security review)

- **The database is the authority.** A person with a verified authenticator gets no tenant data until the session is `aal2`. Restrictive RLS policies call `private.mfa_satisfied()`, and definer RPCs check it too.
- **D-07 is a database setting** (`private.app_settings.admin_mfa_required`, default **on**). While it is on, high-privilege permissions count only in `aal2` sessions.
- **The app reads assurance only from the database** (`my_assurance()`), never from session cookie contents.
- **Every workspace page calls `requireWorkspace()`**, because layouts are skipped on client navigations.
- **Login and recovery responses have a minimum duration**, and the recovery email is sent after the response.

## 7. First administrator bootstrap (FEAT-008)

There are no hard-coded credentials, no seed passwords in remote environments and no bootstrap HTTP endpoint.

1. The Product Owner creates the production Supabase project and sets SMTP, redirect URLs and settings (step-by-step in [DEPLOYMENT.md](DEPLOYMENT.md)).
2. From a trusted machine, the operator runs `pnpm bootstrap:platform-admin --email owner@yourdomain` (with `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the shell environment). It reads the secret key from the shell environment (never from a file in the repo) and:
   - refuses to run if any active `platform_admins` row exists (one-time);
   - asks for interactive confirmation of the project URL;
   - creates the auth user (or finds the existing one), inserts `platform_admins`, writes audit `platform.admin.bootstrapped` with `actor_type = 'system'`;
   - sends a password-setup link (recovery flow), so no password is ever handled by the script.
3. The owner sets a password, **must enrol TOTP** on first login, and can then invite further platform admins and onboard businesses.
4. Business owners are never created by script: a platform admin onboards a tenant (wizard) and the owner receives an invitation with the `business_admin` system role ([USER_ONBOARDING.md](USER_ONBOARDING.md)).

## 8. Supabase Auth configuration checklist (per environment)

Site URL = environment `APP_URL`; redirect allow-list = exact URLs (`APP_URL/auth/confirm`, `APP_URL/invite/*` if needed), **no wildcards on production**; email sign-ups disabled; email confirmations on; secure email change on; custom SMTP → Resend (production/staging); email templates from `supabase/templates/` (token-hash links); access token 900 s; refresh token rotation on; TOTP MFA enabled; leaked-password protection on if available; rate limits reviewed.
