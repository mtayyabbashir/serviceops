# FEAT-011: Status

| Field      | Value                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Stage      | 8 complete (independent review findings fixed)                                                 |
| Readiness  | Locally verified (not staging verified, not production ready)                                  |
| Branch     | `feat/FEAT-011-services-resources`                                                             |
| Migrations | `20261125190000_feat011_services_resources.sql`, `20261125192130_feat011_review_hardening.sql` |

## Known limitations

- Staff skill requirements per service wait for FEAT-012 (D11-10).
- Nothing references services/resources yet, so "delete" always deletes; FEAT-014 must replace `private.service_reference_count` / `resource_reference_count` with appointment counts (D11-7).
- The editor edits the first required resource type (prototype behaviour); additional types set through the RPC are displayed and kept.
- No screen to rename or remove categories and resource types (find-or-create only).
- Visual-regression baselines for these two screens were not added (prototype baseline screenshots are for the demo data, not the new seed).
