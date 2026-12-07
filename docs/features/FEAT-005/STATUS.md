# FEAT-005: Status

| Field      | Value                                          |
| ---------- | ---------------------------------------------- |
| Stage      | 8: independent review findings fixed           |
| Readiness  | Locally verified (not on staging)              |
| Branch     | `feat/FEAT-005-user-management`                |
| Migrations | `20261207232000_feat005_member_management.sql` |

## Delivered (pilot scope)

Member directory with email and last sign-in; Change roles with delegation, no escalation and branch scope; Business Admins manageable by Business Admins; last-admin guard on roles and status; aal2, rate limit, optimistic version, audit; mobile layout fix for wide tables.

## Known limitations (deferred)

- No filters, search or pagination in the member list (pilot businesses have under 30 members).
- Reset MFA and View activity row actions are not built (audit log viewer FEAT-009 can filter by resource).
- Final deactivation does not ban the Supabase account or sign it out globally; access is cut by RLS on the next request.
- Platform admins cannot manage tenant members from the platform console.
- Assignments the viewer cannot remove are kept and shown as "Kept" (or counted, at branches the viewer cannot see); a Business Admin can remove them.
