# FEAT-005: Functional specification

Screen: **Team & permissions** (`/app/[tenant]/staff`, prototype SCR-13). No redesign: the existing Team members card gains columns and row actions in the prototype's table and button styles.

## Team members card

| Column        | Content                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------ |
| Member        | Avatar initials, name, email (small, muted)                                                |
| Role & branch | One line per role: role name · branch (or "All branches")                                  |
| Status        | Status badge                                                                               |
| Last sign-in  | Date, or "Never"                                                                           |
| Member since  | Activation date, or "—"                                                                    |
| Actions       | "Change roles" (needs `role.assign`) and the status control; "You" on the viewer's own row |

## Change roles dialog

- Title "Change roles: <name>", subtitle "New permissions apply on their next request."
- One checkbox per role/branch pair the viewer may assign (`assignable_roles`), pre-checked with the member's current roles.
- Current roles the viewer could not grant are listed as "Kept (you can't change these)" and are always resubmitted unchanged.
- Save sends the full set; at least one role is required.
- Messages (role="alert" in the dialog):

Messages come from `MEMBER_ROLE_MESSAGES` in `src/modules/team/roles-schema.ts` (one per database result key: forbidden, conflict, self, last_admin, invalid_role, invalid_branch, branch_not_covered, role_not_delegable, rate_limited, invalid_input). A refused session without two-step verification reads "Change denied. Verify your access and two-step verification."

On success the dialog closes, a toast "Roles updated for <name>" appears and the list refreshes.

## Status control

Unchanged UI. Business Admins are no longer shown as "Protected": another Business Admin can suspend or deactivate them unless they are the last active one ("The business must keep at least one active Business Admin.").
