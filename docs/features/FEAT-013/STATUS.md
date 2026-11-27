# FEAT-013: Status

| Field      | Value                                                                                 |
| ---------- | ------------------------------------------------------------------------------------- |
| Stage      | 8: independent review done, findings fixed                                            |
| Readiness  | Locally verified                                                                      |
| Branch     | `feat/FEAT-013-customers`                                                             |
| Migrations | `20261125190805_feat013_customers.sql`, `20261125224100_feat013_review_hardening.sql` |

## Known limitations

- Visit counts, spend and visit history are placeholders until appointments (FEAT-014) and payments (FEAT-016).
- Service Providers have no `customer.view`, because "own" customers need bookings. Their minimal search is business-wide meanwhile (D13-5).
- The Customers menu entry follows `customer.view`. Booking-only roles reach Customer lookup by URL until quick booking (FEAT-014) embeds the picker.
- Erasure needs an aal2 session, so E2E does not run it end to end; pgTAP covers it, and E2E checks the aal1 refusal path.
- Export runs inside the request (at most 10,000 rows). Larger businesses will need a background export.
- Seeded phone numbers (0300 111…, 0321 222…, 0333 444…) are synthetic but look real: Wave 3 messaging must never send to seeded or non-production data.
