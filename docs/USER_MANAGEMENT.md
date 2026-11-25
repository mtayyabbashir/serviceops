# User Management (FEAT-005), proposed

Extends the prototype's **Team & users** screen (SCR-13) without redesigning it. Two tabs are added in the existing tab style: **Members** and **Invitations**. The existing **Employees** data (shifts, specialty, commission) moves to a separate `staff_members` record, because not every service provider needs a login and not every user is a provider. An employee can be linked to a member.

## 1. Three independent states

| Concept                 | Lives in                | Values                              | Who changes it                                    |
| ----------------------- | ----------------------- | ----------------------------------- | ------------------------------------------------- |
| Identity                | `auth.users` (Supabase) | exists / email confirmed / banned   | Supabase; platform (ban)                          |
| Invitation              | `invitations`           | pending, accepted, expired, revoked | inviter / system                                  |
| Membership (per tenant) | `memberships`           | active, suspended, deactivated      | tenant admins with `user.manage` / `user.suspend` |

The list shows a combined **display status**: _Invited_ (pending invitation, no membership), _Active_, _Suspended_, _Deactivated_, plus a delivery hint for invitations.

## 2. Members list

Columns: name, email, roles (badges, with branch), status badge, last sign-in, invited by, activated date. Filters: status, role, branch. Search: name/email (server-side, paginated 25/page, sorted by name). Row actions (shown only when permitted, and re-checked server-side): View, Change roles, Suspend, Reactivate, Deactivate, Reset MFA, View activity (audit filtered to the user).

Data comes from a `member_directory` view (`security_invoker = true`) joining memberships, profiles, roles and the last sign-in. Email comes from `auth.users` through a definer function that returns only members of tenants the caller can view.

## 3. Membership lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: invitation accepted
  active --> suspended: suspend (temporary, reason required)
  suspended --> active: reactivate
  active --> deactivated: deactivate (left the business)
  suspended --> deactivated: deactivate
  deactivated --> active: re-invite or reactivate (user.manage)
```

| Transition   | Permission     | Effects                                                                                                                                                              |
| ------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suspend      | `user.suspend` | Immediate data lockout for that tenant (RLS live check); audit; optional email notice                                                                                |
| Reactivate   | `user.manage`  | Access restored; audit                                                                                                                                               |
| Deactivate   | `user.manage`  | Lockout; role assignments kept for history but inactive; if the user has no other active membership → Supabase ban + global sign-out (server-only admin call); audit |
| Change roles | `role.assign`  | Only delegable roles; new permissions apply on the next request; audit with before/after                                                                             |

## 4. Guard rails

- **Last admin:** an RPC refuses any change that would leave a tenant with zero active members holding the `business_admin` role (BR-ID-05). This is tested.
- **Self-protection:** users cannot suspend or deactivate themselves, or remove their own last admin role.
- **No escalation:** a caller cannot assign a role containing permissions they lack (BR-RL-05).
- **Tenant boundary:** every RPC derives the tenant from the target membership and checks the caller's permission in _that_ tenant.
- **Platform admins** manage tenant users only through audited platform functions.

## 5. User profile data

Stored: first/last name, phone (optional), avatar (Storage, private bucket, `tenant`-agnostic user path), last seen. Not duplicated: password, email verification state, MFA factors (all in Supabase Auth). Email changes go through Supabase's secure email change (confirmation to both addresses).

## 6. Activity

"View activity" reads `audit_events` where `actor_user_id = user` or `resource_id = membership`, limited to the current tenant, for callers with `audit.view`.
