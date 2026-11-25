# FEAT-004: Security Review (Stage 4)

| Threat                                   | Mitigation                                                                                                                                                                                         | Test             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| T5 privilege escalation via custom roles | Permissions ⊆ editor's delegable set, enforced in the RPC; system roles immutable (trigger)                                                                                                        | AC-004-02, pgTAP |
| Cross-tenant role tampering              | RPC takes the tenant from the server (resolved from the caller's verified membership), requires business-wide `role.manage` there, and rejects roles of any other tenant with the same `forbidden` | AC-004-07        |
| Look-alike roles (social engineering)    | Built-in names reserved                                                                                                                                                                            | AC-004-03        |
| Mobile role with powerful rights         | DB trigger (FEAT-002) + RPC check                                                                                                                                                                  | AC-004-04        |
| Lost update                              | Optimistic `version`                                                                                                                                                                               | AC-004-06        |
| Second-factor bypass                     | `role.manage` is high-privilege → requires aal2 under D-07 via `permission_usable`                                                                                                                 | AC-004-08        |
| Repudiation                              | Audit events with before/after codes                                                                                                                                                               | AC-004-10        |
| Abuse (role spam)                        | 50 active custom roles cap                                                                                                                                                                         | pgTAP            |

Stage 8 results: see [VERIFICATION.md](VERIFICATION.md).
