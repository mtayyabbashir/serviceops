# FEAT-009: Security Review (Stage 4)

| Threat                                | Mitigation                                                                                                                                      | Test                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Cross-tenant read of audit events     | List is SECURITY INVOKER (unchanged RLS); export filters by tenant and checks `audit.view` there; tenant resolved from the verified membership  | pgTAP 080, AC-009-05          |
| Directory harvesting via the name RPC | Only members/former members of the tenant, only for audit.view holders, names only (no email), ≤ 1,000 ids                                      | pgTAP 080 (outsider, no perm) |
| Second-factor bypass                  | `audit.view` is high-privilege: `permission_usable` → aal2 under D-07; restrictive `audit_events_mfa_satisfied`                                 | pgTAP 080 (D-07, aal1 factor) |
| Secret / PII disclosure in UI or CSV  | Masking server-side before data reaches the browser (IP, fingerprints, token-like keys, JWTs, long opaque strings); values clipped to 200 chars | unit `audit.test.ts`          |
| CSV formula injection                 | Apostrophe prefix for `= + - @ \t \r`; RFC 4180 quoting                                                                                         | unit                          |
| Unaudited bulk export / exfiltration  | Export audited in the same transaction (row count + filters); 10/hour/person; 10,000-row cap; refusals recorded (`access.audit_export.denied`)  | pgTAP 080, E2E export         |
| Filter injection                      | RPC parameters (no PostgREST filter strings); prefixes validated; search uses `position()`; Zod on the server drops invalid input               | pgTAP 080, unit               |
| CSRF on export                        | Server Action (POST + Next.js origin check), not a GET link                                                                                     | design                        |
| Log tampering                         | Unchanged: no insert/update/delete for API roles; immutability triggers (FEAT-002)                                                              | pgTAP 000/010                 |

Residual risk: an `audit.view` holder can read the names of all (former) members of their business (they can already see who acted). Stage 8 results: [VERIFICATION.md](VERIFICATION.md).
