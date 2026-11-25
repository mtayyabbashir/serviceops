# FEAT-009: Status

| Field      | Value                                     |
| ---------- | ----------------------------------------- |
| Stage      | 7 done (tests); Stage 8 review pending    |
| Readiness  | Locally verified                          |
| Branch     | `feat/FEAT-009-audit-viewer`              |
| Migrations | `20261125182643_feat009_audit_viewer.sql` |

## Known limitations

- Sign-in events are not tenant-scoped today, so they don't appear in a business's log (D9-2). A per-tenant sign-in trail needs the active tenant recorded at sign-in (future change).
- The "Platform" person filter matches `actor_type = platform_admin`; FEAT-008's `platform.*` events logged with actor type `user` are labelled "Platform" but are found through the Platform activity type, not that person filter.
- No total count and no jump-to-page (keyset paging, D9-8).
- The CSV is built in memory (≤ 10,000 rows, a few MB); streaming can come later if the cap rises.
