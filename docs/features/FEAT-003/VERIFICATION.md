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

Stage 8 independent review: see below (pending at the time of writing).
