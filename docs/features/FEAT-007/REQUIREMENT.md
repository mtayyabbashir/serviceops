# FEAT-007: Email Platform: Requirement

**Wave:** 1 · **Design:** [docs/EMAIL_ARCHITECTURE.md](../../EMAIL_ARCHITECTURE.md) · **Prototype:** none (no UI in this feature)

## Business objective

The product can send transactional email (first: staff invitations in FEAT-006) reliably and safely: every email is queued in the database together with the business change that caused it, delivered once even when the provider or the server fails, tracked through delivery, and never sent to addresses that bounced or complained. Staging and test environments cannot email real people.

## Actors

Trusted server code (enqueues) · outbox worker (Vercel Cron) · Resend (delivery, signed webhooks) · Business Admins with `user.view` (read invitation delivery status) · developers (local Mailpit).

## Scope

Outbox, delivery-event and suppression tables; enqueue/claim/result/webhook/retention database functions; `EmailService` with providers `resend`, `mailpit`, `console`, `fake`; typed templates (system notice, invitation); worker and webhook routes; recipient allow-list; daily Vercel cron.
**Out of scope:** Supabase Auth SMTP through Resend (dashboard setting, Product Owner action with D-08), DNS records, a Resend account/API key/webhook (none configured yet), screens showing delivery status (FEAT-006), welcome / security-notice / account-status / admin-alert templates (with the features that send them), lifting suppressions in the UI.

## Decisions taken under D-13 (Product Owner can overrule)

| ID    | Decision                                                                                                                                                                                                                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D7-1  | Templates are typed TypeScript functions producing subject, HTML and text, with every value escaped and variables validated by Zod. React Email is not added (no new dependency).                                                                                     |
| D7-2  | Resend is called through its HTTP API with `fetch`; no SDK. `Idempotency-Key` = outbox message id.                                                                                                                                                                    |
| D7-3  | The rendered body is never stored. Template variables (which may hold an invitation link) are kept in `private.email_payloads`, readable by no API role, and deleted as soon as the message is sent or finally fails.                                                 |
| D7-4  | At most 6 attempts: the first plus 5 retries after 1 m, 5 m, 30 m, 2 h and 6 h. Network errors, 408, 409 (concurrent idempotent request), 429 and 5xx are retried; other 4xx, bad templates and blocked recipients fail at once.                                      |
| D7-5  | The recipient allow-list applies to providers that deliver to real inboxes (`resend`) and is checked when sending, so it also covers emails queued by database functions. Empty list = nobody (fail closed); `*` = everyone, for production only.                     |
| D7-6  | People with `user.view` for the **whole business** can read their business's invitation email status. Branch-scoped viewers can't yet (FEAT-006 may widen this by joining invitations). System emails, events and suppressions are server-only.                       |
| D7-7  | Enqueueing to a suppressed address records the message as `suppressed` (nothing is sent) instead of raising an error. Complaints, provider suppressions and bounces not marked `Transient` suppress the address, also for emails sent outside the outbox (Auth SMTP). |
| D7-8  | A final failure writes the audit event `email.delivery.failed`; the admin-alert email arrives with the admin screens (FEAT-005/008b).                                                                                                                                 |
| D7-9  | Vercel Hobby allows daily cron jobs only: the worker runs daily (`17 3 * * *` UTC) and callers trigger delivery right after their response with `deliverOutboxAfterResponse()` (`after()`). Switch to every minute on Pro (D-02).                                     |
| D7-10 | Local delivery uses Mailpit's HTTP send API (`POST /api/v1/send`, available in the bundled Mailpit 1.31), loopback URLs only. `mailpit` and `fake` are refused on Vercel deployments; staging keeps `console` until the Resend domain is verified.                    |
| D7-11 | Refused webhook calls are audited (`email.webhook.rejected`), capped at 60 per hour so forged traffic can't fill the audit log. Without a configured secret the webhook answers 503 so Resend retries later.                                                          |
| D7-12 | Each worker run also applies the 180-day retention purge (DATABASE.md §8); queued and in-flight messages are never purged.                                                                                                                                            |
| D7-13 | Links in the invitation email must point to this application (`NEXT_PUBLIC_APP_URL` origin), otherwise rendering fails.                                                                                                                                               |
| D7-14 | Built on the FEAT-008a branch (not yet merged), as instructed; the migration timestamp follows FEAT-008a's.                                                                                                                                                           |
