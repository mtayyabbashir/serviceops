# FEAT-002: Security Review (Stage 4)

| Threat                                       | Mitigation                                                                                                                 | Test                             |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| T4 cross-tenant read/write                   | Tenant sets from verified memberships; composite FKs; per-command policies                                                 | AC-002-01/02, cross-tenant pgTAP |
| T11 suspended user keeps access              | Live membership/tenant status in every policy                                                                              | AC-002-04/05                     |
| T5/T6 escalation via role tables or metadata | No direct writes to roles/memberships/assignments; privileges never read from `user_metadata`                              | AC-002-08                        |
| T7 mass assignment on profiles               | Column-level update grants                                                                                                 | AC-002-07                        |
| T17 definer abuse                            | `search_path = ''`, qualified names, minimal execute grants, guard tests                                                   | guard suite                      |
| T19 audit tampering/forgery                  | No API insert/update/delete; trigger blocks UPDATE and early DELETE (even for owner); writer callable by service_role only | AC-002-10                        |
| T20 platform admin overreach                 | Platform read requires aal2; no blanket write bypass                                                                       | AC-002-09                        |
| T14/T23 abuse                                | Rate limiter primitive                                                                                                     | AC-002-12                        |
| Seed credentials                             | Local-only password documented as such; seed never applied remotely (`db.seed` only runs on local reset)                   | review                           |

Residual: platform-admin read access to all tenant audit events is broad by design (support); write paths for platform come in FEAT-008 with audit.
