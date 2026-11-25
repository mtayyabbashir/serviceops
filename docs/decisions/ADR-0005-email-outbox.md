# ADR-0005: Email delivery architecture

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

Supabase's built-in email sender is limited to 2 emails/hour. Vercel request handlers cannot run long background work. Business changes and email sends cannot share a transaction.

## Decision (proposed)

Supabase Auth emails → Resend **SMTP**. Application emails → `EmailService` writes an outbox row in the business transaction; delivery happens via the Resend **API** behind an `EmailProvider` interface, first attempted with Next.js `after()` and then by a per-minute Vercel Cron worker (`for update skip locked`, backoff, `Idempotency-Key`). Delivery state comes from Svix-verified Resend webhooks.

## Consequences

No queue vendor; at-least-once processing made effectively-once by idempotency keys. Requires Vercel Pro for per-minute cron (Hobby is once a day). Swappable provider.
