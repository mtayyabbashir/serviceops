# FEAT-005: Security review

## Stage 4 (design)

| Threat (STRIDE)                    | Control                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Elevation: grant a stronger role   | Delegation rule in the database (caller must hold every permission of the role; business_admin only by admins) |
| Elevation: strip a stronger member | Removing a role uses the same rule; only admins manage admins                                                  |
| Elevation: self-promotion          | Self changes refused                                                                                           |
| Denial: lock the business out      | Last-admin guard on roles and status, under a tenant lock                                                      |
| Tampering: lost update             | Optimistic `version`; tenant + membership row locks                                                            |
| Spoofing: stolen password session  | aal2 required                                                                                                  |
| Information disclosure: emails     | Directory limited to `user.view` holders and to memberships visible under RLS, MFA-satisfied session           |
| Cross-tenant                       | Membership, role and branch must belong to the tenant; tenant from the verified membership                     |
| Repudiation                        | Audit for changes and refusals; rate limit 60/h                                                                |

## Stage 8 (independent code review)

Pending. Recorded here when the independent reviewer subagent reports.
