# FEAT-012: Technical specification

Migration `supabase/migrations/20261125191114_feat012_staff_rosters_leave.sql` (forward-only). Extension `btree_gist` (schema `extensions`) for exclusion constraints.

## Tables (all `tenant_id`, RLS + restrictive `<table>_mfa_satisfied`, composite FKs)

| Table                 | Key points                                                                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `staff_profiles`      | `membership_id` → `memberships (tenant_id, id)` `on delete set null (membership_id)`, unique per business; colour `#rrggbb`; `skills text[]`; status active/inactive; `version`.               |
| `staff_branches`      | PK (staff, branch); FKs to `staff_profiles (tenant_id, id)` (cascade) and `branches (tenant_id, id)`.                                                                                          |
| `staff_working_hours` | ISO weekday; FK `(tenant_id, staff_id, branch_id)` → `staff_branches` (cascade); checks end > start, break inside; **exclusion** no overlap per person per weekday (any branch).               |
| `roster_exceptions`   | `kind` shift/day_off with shape check; FK to the assignment for shifts; `unique (staff_id, on_date)`; `version`.                                                                               |
| `leave_requests`      | type, `starts_on`/`ends_on` (≤ 61 days), status, requested/decided/cancelled by+at, note, `version`; **exclusion** no overlapping pending/approved per person; decided_at ⇔ approved/rejected. |

API roles have `select` only; every write is a SECURITY DEFINER function.

## Helpers (private, definer, `search_path = ''`)

`my_staff_ids()` (profiles linked to the caller's active membership), `staff_ids_with_any(perms[])` (business-wide grants, a grant at one of the person's branches, or own), `can_manage_staff(staff, perm)` (business-wide, or the perm at **every** branch of the person — D12-3), `tenant_today(tenant)`, `parse_week(jsonb)` (immutable, not definer; no temp tables in definer code), `staff_working_windows(staff, date)` (service_role only; for FEAT-014).

## RPCs (P0001 error keys mapped in `src/modules/staff/errors.ts`)

| Function                                                 | Authorization                                                             | Notes                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `save_staff_profile(...)`                                | create: `staff.manage`; update: `can_manage_staff`; every branch in scope | member must be active + visible to caller; one profile per member; versioned |
| `save_staff_week(staff, branch, days jsonb)`             | `roster.manage` at that branch                                            | replaces that branch's week; branch hours; overlap → `shift_overlap`         |
| `save_roster_exception(...)` / `delete_roster_exception` | `can_manage_staff(.., 'roster.manage')`                                   | today..+366 days; branch hours; duplicate → `exception_exists`; versioned    |
| `request_leave(staff, type, from, to, reason)`           | own profile + `leave.request`, or `can_manage_staff(.., 'leave.approve')` | not past, ≤ 61 days, active profile; overlap → `leave_overlap`               |
| `decide_leave(id, decision, note, version)`              | `can_manage_staff(.., 'leave.approve')`, not own                          | pending only                                                                 |
| `cancel_leave(id, version)`                              | own + `leave.request`, or approver                                        | pending/approved, not ended                                                  |

All: `auth.uid()` required, rate limit (`staff.write` 120/h, `roster.write` 240/h, `leave.write` 30/h requests, 120/h decisions), audit events `staff.profile.created|updated`, `roster.hours.updated`, `roster.exception.created|updated|deleted`, `leave.requested|approved|rejected|cancelled`. Added to the reviewed RPC list in `000_security_guards`.

## App

- `src/modules/staff/availability.ts`: pure `workingWindows`, `localWorkingIntervals`, `isWithinWorkingTime`, time-zone helpers (Intl-based, two-pass; Karachi fixed +05:00). Same rules as the SQL function.
- `schema.ts` (Zod), `actions.ts` (Server Actions: Zod → `getUser()` → tenant from `getWorkspace` → user-scoped RPC → `revalidatePath`), `repository.ts` (RLS reads), `errors.ts`.
- `src/app/app/[tenant]/roster/page.tsx` (calls `requireWorkspace`, nav-based access check) and `src/components/staff/RosterManager.tsx`.
