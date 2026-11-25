# FEAT-010: Security Review (Stage 4)

| Threat                                               | Mitigation                                                                                                                                       | Test                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| Elevation: branch-scoped role changes business data  | Writes require `settings.manage` / `branch.manage` from an organization-scoped role (`holds_org_permission`); pages use the same rule           | pgTAP D10-3, mutation A       |
| Cross-tenant tampering                               | Tenant resolved server-side from the verified membership; functions check authority in that tenant; branch must belong to it                   | AC-010-05                     |
| Tampering via direct API writes (bypassing audit)    | `tenants` has no write grants; `branches` insert/update revoked (D10-5)                                                                          | AC-010-04, 010/020 updated    |
| Invalid configuration breaking bookings              | Strict key/value validation in SQL (CHECK + function) and Zod; unknown keys refused; complete object required on save                            | AC-010-03, mutation B         |
| Look-alike / duplicate branch names                  | Case- and space-insensitive unique index; control and invisible characters refused in names                                                      | AC-010-12, mutation C         |
| Denial of service to staff (suspending all branches) | Last-active-branch guard under a tenant row lock; suspending warns that branch-only staff lose access                                            | AC-010-15                     |
| Second-factor bypass                                 | Both permissions are high-privilege → aal2 under D-07 via `permission_usable`                                                                    | AC-010-07                     |
| Repudiation                                          | Audit events with actor and before/after values; refusals recorded as `access.*.denied` by the server                                            | AC-010-09, AC-010-18          |
| Lost update                                          | Optimistic versions                                                                                                                              | AC-010-08                     |
| Abuse                                                | DB rate limits (30/60 per hour) + server attempt counter; 100-branch cap                                                                         | AC-010-17                     |
| Information disclosure                               | Settings and branch directory readable only by active members of the business (unchanged FEAT-002 rule, D10-9); no personal data in either     | AC-010-10, 010 (cross-tenant) |
| Injection / XSS                                      | Parameterised RPC calls; React escaping; values validated by type and pattern                                                                    | unit + pgTAP                  |

Residual risks for Stage 8: see [VERIFICATION.md](VERIFICATION.md).
