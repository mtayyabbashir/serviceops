# FEAT-007: Verification

**Date:** 2026-11-25 · **Readiness:** **locally verified** against a real local Supabase stack and Mailpit 1.31. Not staging verified; no Resend account, key or webhook exists yet, so no real email was sent and the Resend provider is tested with a fake `fetch` only.

| Command                                                                                              | Result                                                                                                                          |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `pnpm exec prettier --check .`                                      | pass                                                                                                                            |
| `pnpm test`                                                                                          | **126/126** (new `email.test.ts`: 43)                                                                                           |
| `pnpm db:reset` then `pnpm test:db`                                                                  | **289/289** (new `080_email_outbox`: 72; guard allow-list unchanged: no new authenticated RPC)                                  |
| `pnpm env:local http://127.0.0.1:3100 && pnpm build && E2E_DOCKER_REUSE_HOST=1 pnpm test:e2e:docker` | **101 passed**, 11 skipped (new `email.spec.ts`: 5 passed on desktop, 5 skipped on mobile by design; 6 existing viewport skips) |
| `email.spec.ts` again after the last code change (`deliverOutboxAfterResponse`)                      | 5 passed, 5 skipped                                                                                                             |
| Mutation: `private.email_apply_status` without the rank rule (in a rolled-back transaction)          | 2 pgTAP failures (`delivered`, late `delayed` overwrote it)                                                                     |
| Mutation: `escapeHtml` returns its input                                                             | 4 unit failures (all escaping tests)                                                                                            |

What the E2E run proves locally: a message queued with `email_enqueue` is delivered by `GET /api/jobs/email-outbox` (Bearer secret) through the Mailpit provider exactly once, escaped, with its variables deleted; the invitation template arrives with a link to the app; the webhook route refuses forged, tampered and stale signatures (audited), stores a valid event once and moves the message to `delivered`; a row locked by one session is skipped by another session's claim and claimed after release.

Not verified: real Resend delivery and real webhooks (needs D-08 domain verification, a sending-only API key and a webhook endpoint: Product Owner actions); Vercel Cron invoking the route (runs only on a deployment); `deliverOutboxAfterResponse()` has no caller yet (first use in FEAT-006); Supabase Auth SMTP through Resend (dashboard setting).

## Stage 8: independent review

Pending: to be done by the reviewer of this branch (no reviewer subagent was available to this session, so none was used).
