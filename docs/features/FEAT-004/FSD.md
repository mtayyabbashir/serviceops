# FEAT-004: Functional Specification

| ID        | Requirement                                                                                                                                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-004-01 | People with `role.view` open **Roles & permissions** and see stats, a role directory (system and custom: name, description, type, experience, scope, assigned users, status) and the permission matrix of every active role. |
| FR-004-02 | People with `role.manage` create a custom role: name (3–60), description (≤ 300), scope (assigned branch / all branches), experience (standard / mobile-first), permissions grouped by module.                               |
| FR-004-03 | Permissions the editor doesn't hold are shown but disabled, marked "You can’t grant this". Server and database refuse them regardless.                                                                                       |
| FR-004-04 | Editing works the same way; if the role changed since it was opened, saving fails with "This role was changed by someone else. Reload and try again."                                                                        |
| FR-004-05 | Archive (refused while assigned, showing the assigned count) and restore.                                                                                                                                                    |
| FR-004-06 | Built-in roles are read-only and can be viewed.                                                                                                                                                                              |
| FR-004-07 | Every create, update, archive and restore is audited with before and after permission sets.                                                                                                                                  |
| FR-004-08 | People without `role.view` see the no-access page.                                                                                                                                                                           |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- | ------- | -------- | ---------- |
| AC-004-01 | Given the owner, when they create "Senior Receptionist" with three permissions, then it appears in the directory and the matrix. |
| AC-004-02 | Given an editor without `payment.refund`, when they try to save a role containing it (UI or direct RPC), then it is refused.     |
| AC-004-03 | Given a role named like a built-in role ("Receptionist"), when saved, then it is refused.                                        |
| AC-004-04 | Given a mobile-first role, when a high-privilege permission is added, then it is refused.                                        |
| AC-004-05 | Given an assigned role, when archived, then it is refused; given an unassigned role, archive and restore work.                   |
| AC-004-06 | Given a stale version, when saved, then it is refused.                                                                           |
| AC-004-07 | Given a member of another business, when they call the RPCs for this business's role, then they are refused.                     |
| AC-004-08 | Given admin MFA required and an aal1 session, when the owner saves a role, then it is refused.                                   |
| AC-004-09 | Given a receptionist, when they open Roles & permissions, then they see the no-access page.                                      |
| AC-004-10 | Each change creates an audit event `role.created                                                                                 | updated | archived | restored`. |
