# FEAT-014 — Security review pending

The new booking functions and tables require independent review before merge.
Threat model:

- Tenant ID tampering and branch-scoped permission escalation.
- RLS bypass through joins and nested service queries.
- Concurrency across multiple receptionists sharing a provider/resource; advisory lock + exclusion constraints.
- Capacity inflation / stale medical settings; valid capacity limit and branch timezone.
- Booking-only role customer history enumeration.
- SQL error-message disclosure, denial auditing, rate limits.
- Post-booking staff roster or resource changes making an existing booking invalid.
- Source/channel spoofing: p_source is currently caller-supplied and must be reconciled with role before production.
- Resource capacity race across change of resource status.
- No service-role keys in client; no PHI storage.
- Client-side display not an authorization boundary.

Disposition: NOT YET REVIEWED. Merge blocked until resolved.
