# FEAT-012: Status

| Field      | Value                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------- |
| Stage      | 8 complete: independent review findings fixed (M1, m1–m7, nits)                                 |
| Readiness  | Code implemented, locally verified (not staging verified)                                       |
| Branch     | `feat/FEAT-012-staff-rosters`                                                                   |
| Migrations | `20261125191114_feat012_staff_rosters_leave.sql`, `20261125224041_feat012_review_hardening.sql` |

## Known limitations / deferred

- Medical extended shifts and patient capacity (BR-WF-02/04) wait for business settings integration (D12-8).
- Part-day leave (D12-5); split shifts are stored but edited one per day per branch in the UI (D12-9).
- Structured service–staff skills are linked in FEAT-014 (D12-6).
- Weekly hours have no optimistic version (last write wins per person × branch week).
- Changing branch opening hours (FEAT-010) does not re-validate existing shifts; FEAT-014 must intersect working windows with branch hours.
- Refused attempts are not audited and don't consume the rate limit (the refusal rolls back).
- Residual: a manager could create a second unlinked profile for themselves; another approver must still decide its leave (audit oversight, SECURITY_REVIEW).
- `docs/TRACEABILITY.md` on `main` contains the table twice (pre-existing); FEAT-012 added one row only.
