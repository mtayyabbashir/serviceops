# FEAT-005: Test cases

| ID          | Level | Case                                                                                                                     | Covers        |
| ----------- | ----- | ------------------------------------------------------------------------------------------------------------------------ | ------------- |
| DB-USER-01  | pgTAP | Branch manager: assignable roles are branch-scoped at own branch only; tenant-wide and other-branch refused              | REQ-005-02    |
| DB-USER-02  | pgTAP | Branch manager cannot remove a role it could not grant; denial audited                                                   | REQ-005-03/07 |
| DB-USER-03  | pgTAP | Admin changes roles; version bumps; stale version → conflict; audit `changed`                                            | REQ-005-02/07 |
| DB-USER-04  | pgTAP | Self change refused (roles and status)                                                                                   | REQ-005-04    |
| DB-USER-05  | pgTAP | Non-admin cannot demote or suspend an admin                                                                              | REQ-005-06    |
| DB-USER-06  | pgTAP | Last active admin cannot be demoted, suspended or deactivated; guard is defence in depth                                 | REQ-005-05    |
| DB-USER-07  | pgTAP | Role/branch/membership of another tenant refused; directory empty for a foreign tenant                                   | AC-005-05     |
| DB-USER-08  | pgTAP | New RPCs on the reviewed definer allow-list; branch manager permission matrix includes `appointment.view_own`            | TSD           |
| E2E-USER-01 | E2E   | Admin sees email / "Never"; refused without aal2 with a two-step message; after enrolling TOTP changes roles; DB + audit | AC-005-01/02  |
| E2E-USER-02 | E2E   | Own row shows "You" and no role control                                                                                  | AC-005-01     |
| E2E-USER-03 | E2E   | Team page has no page-level horizontal overflow on mobile                                                                | layout        |
| UNIT-AUDIT  | unit  | Every recorded audit action has a label                                                                                  | REQ-005-07    |
