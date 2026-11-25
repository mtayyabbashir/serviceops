# Email Architecture (FEAT-007), proposed

Resend is the only email delivery provider. Facts verified against official Resend/Supabase docs on 2026-11-25 (search-summary level): SMTP `smtp.resend.com`, port 465 (or 587), user `resend`, password = API key, verified domain required; webhooks are Svix-signed (`svix-id`, `svix-timestamp`, `svix-signature`, verified on the **raw body**); `Idempotency-Key` header on send (24 h); test recipients `delivered@`, `bounced@`, `complained@`, `suppressed@resend.dev`; Supabase's built-in sender is limited to 2 emails/hour, so **custom SMTP is required for any real use**; local email testing is Mailpit (UI port 54324).

## 1. Two delivery paths, no duplication

```mermaid
flowchart LR
  subgraph Supabase Auth
    T1[recovery / email change /<br/>reauthentication templates]
  end
  T1 -->|custom SMTP| R[Resend]
  subgraph App
    BIZ[Business modules] --> ES[EmailService]
    ES --> OB[(email_messages<br/>outbox)]
    W[Outbox worker<br/>after() + Vercel Cron] --> OB
    W --> P[ResendProvider<br/>implements EmailProvider]
  end
  P -->|HTTPS API + Idempotency-Key| R
  R -->|webhooks, Svix-signed| WH[/api/webhooks/resend/]
  WH --> OB
```

| Email                                                          | Path                                          | Template                                                            |
| -------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------- |
| Password recovery                                              | Supabase Auth → SMTP                          | `supabase/templates/recovery.html` (token-hash link + 6-digit code) |
| Email address change                                           | Supabase Auth → SMTP                          | `email_change.html`                                                 |
| Reauthentication (if used)                                     | Supabase Auth → SMTP                          | `reauthentication.html`                                             |
| **Invitation**                                                 | App → Resend API                              | `emails/invitation.tsx` (application token, see ADR-0004)           |
| Welcome / membership activated                                 | App                                           | `emails/welcome.tsx`                                                |
| Password changed, MFA changed (security notices)               | App                                           | `emails/security-notice.tsx`                                        |
| Account suspended / reactivated (optional, per tenant setting) | App                                           | `emails/account-status.tsx`                                         |
| Admin alert: delivery failures                                 | App                                           | `emails/admin-alert.tsx`                                            |
| Appointment confirmations/reminders                            | App (Pilot wave; email first, WhatsApp later) | later                                                               |

Supabase's own invite template is not used (invitations are application emails), so there is no double send.

## 2. Components

- `EmailProvider` interface: `send(message, { idempotencyKey }) → { providerMessageId }`, with typed errors `Transient` | `Permanent`. Implementations: `ResendProvider`, `ConsoleProvider`/`MailpitProvider` (local), `FakeProvider` (tests).
- `EmailService.enqueue(type, recipient, variables, context)`: validates the recipient (format, suppression list, environment allow-list), renders the template (escaped variables, HTML + plain text), stores an outbox row **in the caller's transaction** where possible, and returns the message id.
- **Worker:** attempts delivery right after the response with Next.js `after()`; a Vercel Cron route (`/api/jobs/email-outbox`, every minute on Pro, protected by `CRON_SECRET`) picks up the rest using `select … for update skip locked`.
- **Templates:** React Email components using the ServiceOps palette (navy header, teal button `#087f78`, Inter/system fonts), logo, support contact, security guidance ("We will never ask for your password"), footer with business name; a plain-text alternative for every template. Variables are typed per template; missing variables fail at render time.

## 3. Status model

`queued → processing → sent → delivered`, with branches `delayed`, `bounced`, `complained`, `failed`, `suppressed`.

| Resend event               | Internal status                                  |
| -------------------------- | ------------------------------------------------ |
| API 2xx                    | `sent` (accepted by provider, **not** delivered) |
| `email.delivered`          | `delivered`                                      |
| `email.delivery_delayed`   | `delayed`                                        |
| `email.bounced`            | `bounced` + suppression (hard bounce)            |
| `email.complained`         | `complained` + suppression                       |
| `email.failed`             | `failed`                                         |
| `email.suppressed`         | `suppressed`                                     |
| `email.opened` / `clicked` | not tracked (privacy; tracking off)              |

Out-of-order events: a status only moves "forward" by rank (`delivered` is not overwritten by a late `delayed`); every event is stored in `email_events`.

## 4. Retries

Transient errors (network, 429, 5xx): exponential backoff 1 m, 5 m, 30 m, 2 h, 6 h (max 5 attempts) → `failed` + admin alert. Permanent errors (4xx validation, suppressed): no retry. Idempotency: `Idempotency-Key = email_messages.id` so a retried request never sends twice. Suppressed addresses are never retried; an admin can lift a suppression after correcting the address.

## 5. Webhooks

`POST /api/webhooks/resend`: read the raw body → verify the Svix signature with `RESEND_WEBHOOK_SECRET` (reject with 401, audit-log at warning level) → reject timestamps older than 5 minutes (replay) → upsert into `email_events` on `svix-id` (duplicates ignored) → update the message status by rank → 200. No user session, no CORS.

## 6. Data model

- `email_messages`: `id`, `tenant_id null`, `type`, `template_version`, `recipient_email citext`, `recipient_user_id null`, `related_type`, `related_id`, `status`, `provider`, `provider_message_id`, `attempts`, `next_attempt_at`, `last_error` (sanitized), `sent_at`, `delivered_at`, timestamps. **The rendered body is not stored, and neither are links or tokens** (template variables are kept only until sent, encrypted at rest by Supabase, then nulled).
- `email_events`: `svix_id unique`, `message_id`, `type`, `occurred_at`, `payload_minimal jsonb`.
- `email_suppressions`: `email citext primary key`, `reason`, `source`, `created_at`, `lifted_at`.

RLS: tenant admins with `user.view` can see delivery status for their tenant's invitation messages. Everything else is server-only.

## 7. Security

API key and webhook secret only in server env vars (never `NEXT_PUBLIC_`); SMTP credentials only in Supabase Auth settings; separate Resend API keys per environment with **sending-only** permission and domain restriction; rate limits on every user-triggered email; header injection prevented (provider SDK fields, CR/LF rejected in names/subjects); no passwords, tokens or full links in logs; a non-production **recipient allow-list** (`EMAIL_ALLOWED_RECIPIENTS`, e.g. `*@resend.dev,qa@yourdomain`), so staging cannot email real customers.

## 8. Domain and deliverability (Product Owner action, after approval)

Provisional (D-08): domain `btapinc.com`. Use the dedicated subdomain `notify.btapinc.com`. From `ServiceOps <no-reply@notify.btapinc.com>`, reply-to `info@btapinc.com` (monitored mailbox). Resend shows the SPF (MX + TXT on a `send.` sub-subdomain) and DKIM (TXT) records to add; add DMARC `p=none` with reporting first, then tighten to `quarantine` after 2–4 weeks of clean reports. Using a subdomain avoids touching the root domain's existing mail records. **No DNS changes will be made without your approval**, and email is not production-ready until the domain shows _Verified_ in Resend and a test send to a real inbox passes SPF/DKIM/DMARC.

## 9. Testing

Unit: template snapshots (HTML + text), variable escaping, status ranking, backoff calculation. Integration: `FakeProvider` for business flows; Mailpit for Supabase auth emails locally; webhook signature tests with Svix test vectors (valid, tampered, stale, duplicate). Controlled live check (staging, with approval): send to `delivered@`/`bounced@resend.dev`, confirm webhooks update statuses.
