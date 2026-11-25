# FEAT-013: Security Review (Stage 4)

| Threat                                            | Mitigation                                                                                                                                                                                       | Test                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Cross-tenant read/write of customer data          | RLS from the caller's memberships. RPCs check the permission in the row's (or given) tenant and answer `forbidden` for unknown and foreign ids alike                                             | pgTAP cross-tenant reads, search, create, update, erase      |
| Booking-only roles harvesting personal data       | No table access without `customer.view`. Minimal search returns id, name and masked phone only, needs 4 digits or 2 letters, returns at most 20 results, allows 30/min and 300/h, and is audited | pgTAP column shape, masking, limits, rate limit; E2E MBA     |
| Enumeration through duplicate answers             | Matches are minimal and only for callers who may search; creation needs `customer.create` and is rate-limited                                                                                    | pgTAP minimal creator                                        |
| Bulk exfiltration via export                      | High privilege (aal2 under D-07); 5/h per user and business; at most 10,000 rows; audited with the count; notes excluded; refusals recorded as `access.customer_export.denied`                   | pgTAP export, D-07, rate limit; E2E                          |
| CSV/spreadsheet formula injection                 | `csvCell` prefixes `= + - @ \t \r` with `'`; RFC 4180 quoting                                                                                                                                    | unit                                                         |
| Filter injection in directory search              | Search text reduced to a safe character set and quoted inside the PostgREST filter                                                                                                               | unit                                                         |
| Irreversible erasure by mistake or stolen session | `customer.delete` (Business Admin), always aal2, typed confirmation, versioned, audited                                                                                                          | pgTAP aal1 refused / aal2 allowed; E2E disabled without aal2 |
| Personal data in logs/audit                       | Audit metadata holds ids, field names and counts; never names, phones, emails, notes or search text                                                                                              | pgTAP metadata checks; E2E audit check                       |
| Lost update / duplicate race                      | `version` check; unique index; a unique violation is answered as `duplicate`                                                                                                                     | pgTAP                                                        |
| MFA bypass                                        | Restrictive `customers_mfa_satisfied`; the helpers require MFA satisfaction                                                                                                                      | pgTAP enrolled aal1 vs aal2                                  |
| Health data (D-11)                                | No medical fields; the notes field says not to record clinical details; export excludes notes                                                                                                    | review                                                       |

Residual risks:

- The Postgres rate limiter is coarse (RISK_REGISTER).
- A determined booking agent can still page through names 20 at a time within the limits; every search is audited.
- Service Providers keep a business-wide minimal search until FEAT-014 (D13-5).

Stage 8 results: see [VERIFICATION.md](VERIFICATION.md).
