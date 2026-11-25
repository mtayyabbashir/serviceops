# FEAT-003: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack (Auth, Postgres, Mailpit). Not staging verified.

| Command                                                                             | Result                                                                           |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm format:check` / `lint` / `typecheck`                                          | pass                                                                             |
| `pnpm test`                                                                         | **73/73**                                                                        |
| `pnpm test:db`                                                                      | **111/111**                                                                      |
| `E2E_DOCKER_REUSE_HOST=1 pnpm test:e2e:docker` (Playwright image, real local stack) | **69 passed** on two back-to-back runs (5 viewport-specific skips)               |
| `pnpm baseline:compare`                                                             | sidebar 0.084 % (Front desk counter badge), top bar 0.000 %                      |
| Manual, enforcement on                                                              | Business Admin → `/profile?mfa=required` and held there; receptionist unaffected |

Issues found and fixed during verification:

- **Readable session cookies:** the `@supabase/ssr` default left session cookies readable by page scripts. They are now httpOnly (E2E-proven).
- **Account button had no name on phones:** the new account-menu button had no accessible name on mobile layouts. It now has one (found by axe).
- **Login limiter counted successes:** it counted successful sign-ins, and a 30/IP cap could lock out a shared clinic connection. It now counts only failures per email, with a configurable IP cap (default 100).
- **Top bar shifted 3 %:** the new button's default padding moved the bar against the prototype. Fixed; back to 0 %.
- **Vague password error:** a wrong current password was matched loosely. It now uses Supabase's exact code (`current_password_invalid`), and other errors show a neutral message.
- **Test setup silently skipped:** a test-setup edit had not been applied (an unasserted text replacement), which was hidden on the first run. It is fixed, and the suite passes on repeat runs.

## Stage 8: independent security review

Reviewer: a separate reviewer agent, given the code and the specifications but not my conclusions. It probed a production build, the local Auth and Data APIs, and the database. It found **3 blockers**; all were confirmed and fixed. Each blocker now has a regression test that replays the attack.

| #    | Severity | Finding                                                                                                                                                                            | Disposition                                                                                                                                                                                                                |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1   | Blocker  | MFA challenge bypass: the gate read authenticator status from the session cookie, which the server never verifies. Deleting `user.factors` from the cookie skipped the second step | Fixed: assurance comes from the database (`my_assurance`, using the verified JWT `aal` and `auth.mfa_factors`). E2E replays the cookie edit → still sent to `/login/mfa`                                                   |
| B2   | Blocker  | Gate lived only in the layout, which Next.js skips on client navigations and RSC requests                                                                                          | Fixed: every workspace page calls `requireWorkspace()`; the set-up redirect lives in pages. E2E clicks a menu link while held on the set-up page. A mutation check (gate removed from section pages) makes that test fail  |
| B3   | Blocker  | aal1 tokens had full data access through the Data API: MFA was cosmetic for data                                                                                                   | Fixed in the database: restrictive RLS policies on every tenant table (`mfa_satisfied()`) and MFA checks inside definer RPCs and helpers. pgTAP 040 (20 assertions)                                                        |
| M1   | Major    | Login timing revealed which emails exist (about 58 ms vs 2 ms)                                                                                                                     | Fixed: a minimum response time (700 ms plus jitter) for login, forgot-password and code checks. The recovery email is sent after the response (`after()`). E2E asserts the minimum for known and unknown emails            |
| M2   | Major    | Parallel bad logins exceeded the per-email limit                                                                                                                                   | Fixed: failures are counted atomically before contacting Auth and reset on success. E2E: 8 parallel attempts → at most 5 reach Auth                                                                                        |
| M3   | Major    | `X-Forwarded-For` spoofable outside Vercel                                                                                                                                         | Fixed: proxy headers trusted only when `VERCEL=1`; otherwise a single bucket                                                                                                                                               |
| M4   | Major    | Supabase Auth's own limits are shared by all users of the server IP; no app limit on MFA codes or current-password guesses                                                         | Fixed in part: per-user limits on MFA verification (10/15 min) and password change (5/15 min). **Residual (R-14):** production Supabase Auth limits must be sized for server-side traffic. Deployment checklist item added |
| m1   | Minor    | Double encoding got past the redirect allow-list                                                                                                                                   | Fixed: rejects `%` after one decode, dot-segments and empty segments; unit cases added                                                                                                                                     |
| m2   | Minor    | People with MFA couldn't finish password recovery (Auth requires aal2)                                                                                                             | Fixed: routed through `/login/mfa?next=/reset-password`; E2E covers it                                                                                                                                                     |
| m3   | Minor    | Unsalted email hashes; no IP in audit                                                                                                                                              | Fixed: HMAC with `AUTH_HASH_PEPPER` (required on Vercel); auth audit events record the client IP                                                                                                                           |
| m4   | Minor    | Admin MFA could be switched off by an env var in any environment                                                                                                                   | Fixed: the requirement is a database setting (default on); the env switch is removed. Only the local seed turns it off                                                                                                     |
| m5   | Minor    | `/reset-password` didn't show which account the link opened                                                                                                                        | Fixed: shows the masked email; E2E asserts it                                                                                                                                                                              |
| Nits | —        | getUser for sensitive actions; tenant names before MFA                                                                                                                             | Fixed: `changePassword` and MFA actions use `getUser()`; `my_workspaces` returns nothing before the second step                                                                                                            |

## Final results after the fixes

| Command                                    | Result                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| `pnpm format:check` / `lint` / `typecheck` | pass                                                                    |
| `pnpm test`                                | **76/76**                                                               |
| `pnpm test:db`                             | **131/131** (incl. 20 MFA-enforcement assertions)                       |
| E2E (Playwright image, real local stack)   | **79 passed** on two consecutive runs (5 viewport-specific skips)       |
| Mutation: page gate removed                | B2 test fails as expected; passes once restored                         |
| `pnpm baseline:compare`                    | sidebar 0.084 %, top bar 0.000 %                                        |
| Gitleaks (`dir`)                           | no leaks (fake test values annotated; git-ignored local files excluded) |
