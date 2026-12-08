# FEAT-011: Status

| Field      | Value                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Stage      | 8 complete (independent review findings fixed)                                                 |
| Readiness  | Locally verified (not staging verified, not production ready)                                  |
| Branch     | `feat/FEAT-011-services-resources`                                                             |
| Migrations | `20261125193000_feat011_services_resources.sql`, `20261125193100_feat011_review_hardening.sql` |

## Known limitations

- Staff skill requirements per service wait for FEAT-012 (D11-10).
- Resolved 2026-12-07 (D11-7): `private.service_reference_count` / `resource_reference_count` now count bookings, booked resources, industry service rules and package plans/purchases (`20261207230000_catalog_reference_counts.sql`, pgTAP `096`). Before this, deleting a booked service or resource failed on a foreign key instead of archiving it.
- The editor edits the first required resource type (prototype behaviour); additional types set through the RPC are displayed and kept.
- No screen to rename or remove categories and resource types (find-or-create only).
- Visual-regression baselines for these two screens were not added (prototype baseline screenshots are for the demo data, not the new seed).
