# FEAT-002: Functional Specification

## Requirements

| ID        | Requirement                                                                                                                                                                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-002-01 | A member sees only the tenants where they hold an **active** membership and the tenant is `trial` or `active`.                                                                                                                                                                                           |
| FR-002-02 | A member sees the branches of those tenants; only holders of `branch.manage` may create or update branches; branches are never deleted (suspended instead).                                                                                                                                              |
| FR-002-03 | Every user sees and edits their own profile (name, phone, avatar path only). Holders of `user.view` also see the profiles of members within their scope: the whole tenant for organization-scoped grants, or members assigned to their branch for branch-scoped grants (PERMISSIONS.md scope semantics). |
| FR-002-04 | Members see their own memberships and role assignments; holders of `user.view` see memberships and assignments within their scope (tenant or branch, as above). Nobody writes these tables directly.                                                                                                     |
| FR-002-05 | The permission catalogue and system roles are readable by any signed-in user; custom roles are readable by members of their tenant. Nobody writes them directly; system roles cannot be changed.                                                                                                         |
| FR-002-06 | Platform admins (active grant **and** MFA level `aal2`) can read all tenants, branches and audit events. Without `aal2` they have only their normal member access.                                                                                                                                       |
| FR-002-07 | Audit events are append-only: written only by trusted server functions, readable by holders of `audit.view` (own tenant) and platform admins, never updated, and deletable only after the 2-year retention period.                                                                                       |
| FR-002-08 | A rate limiter allows N actions per key per time window, atomically, callable only by trusted server code.                                                                                                                                                                                               |
| FR-002-09 | Role assignments must be consistent: a branch-scoped role needs a branch, branches and custom roles must belong to the same tenant as the membership.                                                                                                                                                    |
| FR-002-10 | Signed-out visitors can read or write nothing.                                                                                                                                                                                                                                                           |
| FR-002-11 | A profile row is created automatically for every new identity.                                                                                                                                                                                                                                           |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-002-01 | Given a Business Admin of tenant A, when they query tenants/branches/memberships, then only tenant A's rows are returned.                                    |
| AC-002-02 | Given a Business Admin of tenant A, when they insert a branch with tenant B's id, then the insert is rejected; with tenant A's id it succeeds.               |
| AC-002-03 | Given a Receptionist (no `branch.manage`), when they insert or update a branch, then it is rejected, but they can read branches.                             |
| AC-002-04 | Given a member whose membership is suspended, when they query, then they see no rows of that tenant (immediately, without a new login).                      |
| AC-002-05 | Given a member of a suspended tenant, then they see no rows of that tenant.                                                                                  |
| AC-002-06 | Given a signed-out visitor, then every table read/write is refused.                                                                                          |
| AC-002-07 | Given any user, then they can update their own name/phone but not another user's profile, nor protected columns of their own.                                |
| AC-002-08 | Given a Business Admin, then a direct insert into memberships, membership_roles, roles or audit_events is refused.                                           |
| AC-002-09 | Given a platform admin with `aal2`, then all tenants are visible; with `aal1`, only their member tenants.                                                    |
| AC-002-10 | Given an audit event, then UPDATE is refused for every role including the table owner, and DELETE is refused until it is older than 2 years.                 |
| AC-002-11 | Given a user with roles in two tenants, then `has_permission` reflects each tenant independently, and a branch-scoped grant applies only to its branch.      |
| AC-002-12 | Given the rate limiter set to 3 per window, then the 4th call in the window is denied and a different key is unaffected; authenticated users cannot call it. |
| AC-002-13 | Given invalid role assignments (branch role without branch, other tenant's branch or custom role), then they are rejected.                                   |
| AC-002-14 | The permission catalogue in the database equals `src/modules/access/permissions.ts`, and system role grants equal PERMISSIONS.md §2.                         |

## Changes after Stage 8 review

FR-002-03/04 were corrected from tenant-wide to scope-aware visibility to match the approved matrix (PERMISSIONS.md §2). Also added: role tenant/scope immutability, mobile-role restriction (BR-RL-02) in the database, branch tenant immutability, no truncation of the authorization catalogue, database-stamped audit times, and a local-only seed guard.
