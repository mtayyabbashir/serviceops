# FEAT-012: Status

| Field      | Value                                                     |
| ---------- | --------------------------------------------------------- |
| Stage      | 7 complete (tests); Stage 8 independent review pending    |
| Readiness  | Code implemented, locally verified (not staging verified) |
| Branch     | `feat/FEAT-012-staff-rosters`                             |
| Migrations | `20261125191114_feat012_staff_rosters_leave.sql`          |

## Known limitations / deferred

- Medical extended shifts and patient capacity (BR-WF-02/04) wait for business settings integration (D12-8).
- Part-day leave (D12-5); split shifts are stored but edited one per day per branch in the UI (D12-9).
- Structured service–staff skills are linked in FEAT-014 (D12-6).
- Weekly hours have no optimistic version (last write wins per person × branch week).
- Changing branch opening hours (FEAT-010) does not re-validate existing shifts; FEAT-014 must intersect working windows with branch hours.
- Refused attempts are not audited (the refusal rolls back); successful writes are rate-limited inside the database.
- `docs/TRACEABILITY.md` on `main` contains the table twice (pre-existing); FEAT-012 added one row only.
