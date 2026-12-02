# Phase 2 — release hardening (2026-12-02)

Scope: existing ServiceOps modules only; no new standalone functionality, paid provisioning, or remote writes. Separate stacked PR from the current integration head so the running Phase 1 verification is not cancelled. The production release remains gated.

## Live staging evidence (read-only)

- Supabase staging: 98 public tables, 0 without RLS, 0 SECURITY DEFINER functions without empty search_path, 0 anonymous table grants.
- Advisors: 21 deny-by-default tables with RLS and no policies (review intended internal access), one anonymous public portal_business lookup, 92 authenticated SECURITY DEFINER RPCs (explicit inventory exists; per-RPC authorization review still required), leaked-password protection not enabled.
- Performance: 141 foreign-key index advisories; two RLS initplan findings (industry_packs.industry_pack_read and support_agents.support_agents_read). Unused-index advice is not a reason to drop indexes on a nearly empty staging DB. Staging has zero live appointment/customer/payment/inventory rows per estimates; cannot infer production latency or throughput from that sample.
- Remediation: https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys and https://supabase.com/docs/guides/database/database-linter?lint=0003_auth_rls_initplan. Leaked password protection: https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection. Profile indexes on a representative synthetic dataset, then create and review forward-only migrations using the Supabase CLI; do not blindly index every FK or modify hosted policies.

## Code corrections

- Stream-limit inbound provider payloads before full buffering, maintain existing byte caps and signature verification, reject invalid UTF-8 and malformed signed WhatsApp JSON, return non-cacheable responses.
- Email/outbox worker runs independent stages even after a failure, but returns HTTP 503 with safe stage names instead of false success. Integration worker reports failed finalization as 503; WhatsApp worker errors and all authentication responses are non-cacheable.
- Auth audit catch logs error class rather than raw exception message.

## Tests and evidence

- Unit: byte bounds, exact Unicode, streaming cancellation, invalid length/encoding, interrupted body; job authorization and partial-failure status using fake dependencies.
- Local integration: actual unauthorized HTTP endpoints, oversized Resend request, concurrent independent PostgreSQL rate-limit reservations. Existing tests cover booking conflicts, payment idempotency constraints, inventory write restrictions, multi-tenant RLS, MFA, outbox claim concurrency.
- CI and review pending at time of implementation; report actual outcomes on the exact head. No test bypass, weakening permissions, or remote traffic generation. Full concurrent booking/payment/refund/inventory stress, representative-volume query profiling, restore drill, all RPC independent review, provider activation and hosted acceptance remain gates. Backup restore must use a disposable environment, not the live staging project. Do not claim production readiness from this branch.

## Database performance and integrity changes

- CLI-generated migration `20261202102716_release_query_hardening.sql`: two equivalent RLS initplans and nine focused indexes for appointment, inventory, campaign, integration and finance history. No grants, constraints or existing indexes removed. Remaining FK advisories require workload-based prioritization.
- Add 13 pgTAP checks for index presence and policy restrictions. Existing support, industry, MFA and cross-tenant behavior tests remain mandatory.
- Add a mandatory disposable-CI database test: competing transactions for provider and resource bookings, duplicate payment, overpayment, over-refund and inventory consumption, plus reconciled ledger balances. Profile an actual RLS-protected inventory history query with 10,000 synthetic movements and require the intended index. Do not extrapolate to production capacity; retain observed measurements.
- This migration has not been applied to hosted staging or production. Restore drill and independent review remain mandatory before production.
