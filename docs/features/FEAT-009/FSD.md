# FEAT-009: Functional Specification

| FR        | Behaviour                                                                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-009-01 | (FEAT-002) Append-only audit of security events, now viewable.                                                                                                                   |
| FR-009-02 | `/app/[tenant]/audit` lists the tenant's events newest first, 50 per page, with Newer/Older links. Columns: Time (Asia/Karachi), Performed by, Activity, Type, Outcome, Details. |
| FR-009-03 | Filters (URL query, shareable): from/to date (inclusive calendar days in Asia/Karachi), activity type, outcome, person (members, System, Platform); invalid values are ignored.  |
| FR-009-04 | Every recorded action has a human label (`src/modules/audit/labels.ts`); search matches the action code, the label, the resource type and the resource id.                       |
| FR-009-05 | Details dialog: actor, outcome, type, action code, resource, masked IP, request id, event number and the metadata as a readable key/value list (masked per D9-4).                |
| FR-009-06 | "Export log" downloads a CSV of the current filter (max 10,000 newest rows; the toast says when the cap was reached). Each export is audited; 10 per person per hour.            |
| FR-009-07 | People without `audit.view` (or without an aal2 session under D-07) get the no-access page; the nav entry is hidden.                                                             |

## Acceptance criteria

| AC        | Criterion                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| AC-009-01 | An owner who creates a role sees "Created a role" by their name at the top of the log.                                           |
| AC-009-02 | Filters by type/outcome/person/date narrow the list; an empty result shows "No activity matches these filters".                  |
| AC-009-03 | Searching "created a role" or a role id finds the event.                                                                         |
| AC-009-04 | The details dialog shows the role name and permissions; no raw IP, fingerprint or secret is shown.                               |
| AC-009-05 | Another tenant's events, and names of people outside the tenant, are never returned.                                             |
| AC-009-06 | Export downloads the filtered CSV and writes `audit.exported` with row count and filters; the 11th export in an hour is refused. |
| AC-009-07 | A receptionist gets the no-access page; an aal1 session gets nothing while D-07 is on.                                           |
| AC-009-08 | Desktop and mobile layouts have no axe violations (contrast excluded, TD-14).                                                    |

States: empty (no events / no match), error (page error boundary; export errors as toasts), loading (server-rendered; the export button shows "Exporting…").
