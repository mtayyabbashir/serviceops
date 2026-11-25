# FEAT-003: Authentication: Requirement

**Wave:** 1 · **Design:** [docs/AUTHENTICATION.md](../../AUTHENTICATION.md) (approved 2026-11-25) · Delivered in three increments: **3a** sessions/login/protected routes, **3b** password recovery, **3c** profile/change password/MFA.

## Business objective

Only invited, active staff can use a business's workspace. Each person sees their own business and only what their role allows. Sign-in is safe against password guessing, account discovery and unsafe redirects.

## Actors

Staff of any role · platform admins · signed-out visitors.

## Scope (3a)

Supabase SSR clients; `proxy.ts` session refresh, route gating and nonce-based CSP; login and logout; safe post-login redirect; workspace resolved from real memberships (replaces the Wave 0 preview); choose-business page for people in several businesses; account-unavailable, unauthorized and auth-error states; permission-driven navigation from the database; rate-limited, audited login.

## Out of scope

Invitations (FEAT-006), user management (FEAT-005), platform console (FEAT-008), customer accounts (D-05).

## Business rules

BR-ID-01 (no public sign-up), BR-ID-06 (suspension immediate), BR-ID-09 (no account enumeration), BR-ID-10 (password policy), BR-TN-02.

## Assumptions

- A1: The last workspace a person used is remembered in a non-sensitive cookie (slug only) to choose the landing page; it is never trusted for access.
- A2: Login rate limits: 5 **failed** attempts per 15 min per email (hashed); 100 attempts per 15 min per IP (configurable, `LOGIN_MAX_ATTEMPTS_PER_IP`, so a shared clinic connection isn't locked out); Supabase Auth's own limits stay on.
