# FEAT-005: User management (pilot scope)

**Source:** `docs/USER_MANAGEMENT.md`, ROADMAP phase 1 (Identity & access), D-15 pilot scope.

## Problem

A business owner can invite staff (FEAT-006) and suspend or deactivate them (member lifecycle), but cannot
see who has signed in, cannot change a person's roles after they join, and Business Admins are blanket
"Protected", so a business with two owners cannot manage either of them.

## Requirements

| ID         | Requirement                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| REQ-005-01 | The member list shows name, email, roles with branch, status, last sign-in ("Never" if none) and member-since date, to callers with `user.view`. |
| REQ-005-02 | A caller with `role.assign` changes a member's roles, choosing only roles and branches they could also invite to (no escalation, BR-RL-05).      |
| REQ-005-03 | Removing a role needs the same authority as granting it.                                                                                         |
| REQ-005-04 | Nobody changes their own roles or status.                                                                                                        |
| REQ-005-05 | The business always keeps at least one active Business Admin (BR-ID-05), for both role and status changes.                                       |
| REQ-005-06 | Only a Business Admin can change another Business Admin's roles or status.                                                                       |
| REQ-005-07 | Changes require two-step verification (aal2), are rate-limited, refuse stale edits (version), and are audited (changed and denied).              |
| REQ-005-08 | New permissions apply on the member's next request (permissions are read live; no re-login).                                                     |

## Acceptance criteria

- AC-005-01: the directory shows email and last sign-in; the viewer's own row shows "You" and no controls (E2E-USER-01, E2E-USER-02).
- AC-005-02: a Business Admin without aal2 is refused with a message about two-step verification; after enrolling an authenticator the change succeeds, the DB holds the new roles and one `access.member_roles.changed` audit row (E2E-USER-01).
- AC-005-03: a branch manager can assign only branch-scoped roles at their branch and cannot remove a role they could not grant (pgTAP 360).
- AC-005-04: the last active Business Admin cannot be demoted, suspended or deactivated by any path (pgTAP 360).
- AC-005-05: cross-tenant memberships, roles and branches are refused; the directory returns nothing for a tenant the caller is not in (pgTAP 360).

## Out of scope (deferred, see STATUS)

Filters, search and pagination; Reset MFA; View activity; Supabase ban on final deactivation; platform-admin member management.
