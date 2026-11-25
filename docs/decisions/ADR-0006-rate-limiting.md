# ADR-0006: Rate limiting

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

Serverless instances share no memory, so in-memory limiters are ineffective. Options: Vercel WAF rules (coarse, per path), Upstash Redis (new vendor), PostgreSQL.

## Decision (proposed)

`private.check_rate_limit(key, limit, window)`: an atomic upsert-increment on a fixed-window table, called from Server Actions and RPCs for login, recovery, invite, resend, accept, customer search and exports. Supabase Auth's own limits stay on. Vercel WAF can add coarse IP limits later. Move to Upstash if limiter load becomes noticeable on Postgres.

## Consequences

No new vendor or cost; adds a small write per protected action; fixed windows allow bursts at window edges (acceptable for these volumes).
