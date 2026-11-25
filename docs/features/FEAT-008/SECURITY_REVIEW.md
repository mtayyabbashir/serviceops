# FEAT-008a: Security Review (Stage 4)

| Threat                                 | Mitigation                                                                                                                                 | Test                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| Rogue bootstrap / second "first admin" | Service-role-only RPC; table lock + "none exists" check in one transaction; script needs the secret key in the shell and host confirmation | pgTAP, script run     |
| Platform access without second factor  | `is_platform_admin()` requires aal2; console gate holds factor-less admins on the set-up page                                              | AC-008-03, AC-008-08  |
| Business member reaches platform data  | RPCs return nothing / refuse without an active grant; routes 404                                                                           | AC-008-07             |
| Data over-exposure to the platform     | Directory returns tenant metadata and owner contact only (D8-4); no business records                                                       | review of RPC columns |
| Unaccountable suspension               | Reason required; audit with before/after and actor type `platform_admin`                                                                   | AC-008-05             |
| Irreversible mistakes                  | Closed is final in-app (D8-2); dialog states it; concurrent edits refused                                                                  | AC-008-06             |
| Abuse / scripted changes               | 60 changes/hour per admin                                                                                                                  | pgTAP                 |
| Secret handling in the script          | Env vars only, never read from repo files, never printed; refuses `NEXT_PUBLIC_` secret names                                              | code review           |
