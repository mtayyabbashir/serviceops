# ADR-0002: Backend style

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

The backend must run on Vercel + Supabase with minimal infrastructure, keep business logic out of the browser, and enforce transactional invariants (booking, payments, invitations).

## Options

Separate API server (extra hosting; rejected) · Supabase Edge Functions for everything (second runtime and deployment pipeline) · **Next.js Server Actions/Route Handlers + PostgreSQL functions**.

## Decision (proposed)

A modular monolith in `src/modules/*` (schema → service → repository → actions). Multi-row invariants are implemented as PostgreSQL functions (RPC) running as the caller (`security invoker`) unless a definer is justified and documented. Reads use the Data API under RLS from Server Components. Edge Functions are reserved for cases that must run inside Supabase (none planned in Foundation).

## Consequences

One deployment and one language for app code; correctness-critical rules sit next to the data. Developers must write and test SQL (pgTAP).
