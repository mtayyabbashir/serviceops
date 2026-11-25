# FEAT-010: Functional Specification

| ID        | Requirement                                                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-010-01 | People holding `settings.manage` business-wide open **Business settings** (prototype layout): profile fields, default hours, slot interval, cancellation notice, lead time, default deposit, four policy toggles, and (healthcare only) medical capacity.                 |
| FR-010-02 | Saving validates every field on the server and in the database; field errors appear next to the field, other errors in the form and as a toast. Time zone (`Asia/Karachi`) and currency (PKR) are shown read-only.                                                        |
| FR-010-03 | People holding `branch.manage` business-wide open **Business branches**: one card per branch (status, address, team members, opening hours, phone) with **Add branch** and **Edit branch** (name, city, address, phone, opening/closing time, status).                    |
| FR-010-04 | Suspending shows a warning first; the last active branch cannot be suspended. Reactivating works the same way.                                                                                                                                                            |
| FR-010-05 | Branch Managers (`branch.view` for their branch) see their branch card read-only; people without `branch.view`/`branch.manage` and without `settings.manage` see the standard no-access page.                                                                             |
| FR-010-06 | Every change is audited: `settings.updated` (before/after profile and settings), `branch.created`, `branch.updated` (before/after fields), `branch.suspended`, `branch.reactivated`. Refused attempts by people without the permission are recorded as `access.*.denied`. |
| FR-010-07 | `getTenantSettings(tenantId)` returns a complete, typed settings object (defaults for unsaved keys) for later modules.                                                                                                                                                    |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-010-01 | Given the owner, when they change policies and save, then the values are stored and the version increases.                                            |
| AC-010-02 | Given an invalid email, phone, address or a name with invisible characters, when saved, then it is refused.                                           |
| AC-010-03 | Given unknown or missing keys, out-of-range or wrongly typed values, closing ≤ opening, or a required deposit of 0 %, when saved, then it is refused. |
| AC-010-04 | Given any member, when they write `tenants` or `branches` directly through the API, then it is refused.                                               |
| AC-010-05 | Given an admin of another business, when they call the functions for this business or its branch ids, then they are refused.                          |
| AC-010-06 | Given a Branch Manager or receptionist, when they try to change settings or branches, then they are refused (screen and database).                    |
| AC-010-07 | Given admin MFA required and an aal1 session, when the owner saves settings or a branch, then it is refused; aal2 succeeds.                           |
| AC-010-08 | Given a stale version, when saved, then it is refused.                                                                                                |
| AC-010-09 | Settings saves are audited with before/after values; refused saves leave no success event.                                                            |
| AC-010-10 | Members can read their business's booking settings (for booking).                                                                                     |
| AC-010-11 | The owner adds a branch; it starts active.                                                                                                            |
| AC-010-12 | Branch names are unique per business (case and spaces ignored).                                                                                       |
| AC-010-13 | The owner edits a branch; closing ≤ opening is refused (BR-WF-06).                                                                                    |
| AC-010-14 | The owner suspends and reactivates a branch.                                                                                                          |
| AC-010-15 | The last active branch cannot be suspended.                                                                                                           |
| AC-010-16 | A Branch Manager sees only their branch, read-only; a receptionist has no access.                                                                     |
| AC-010-17 | Branch writes are rate-limited.                                                                                                                       |
| AC-010-18 | Every branch change is audited with the actor and before/after values.                                                                                |
