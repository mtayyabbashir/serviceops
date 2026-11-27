# FEAT-012: Staff, rosters & leave — Requirement

**Wave 2.** Booking availability (FEAT-014) depends on it. Prototype screens: `roster` "Rosters & leave" (`rosterPage`, `openRosterShift`, leave editor), provider "My schedule", staff editor working-hours fields (`docs/FEATURE_INVENTORY.md`). Business rules: BR-BK-05, BR-WF-01, BR-WF-03, BR-WF-05, BR-WF-06.

## Business need

A business must record who can be booked, where and when they work, one-off roster changes, and time off, so that bookings only land when the person is really available. Managers approve leave; nobody approves their own.

## Functional requirements

| ID        | Requirement                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-012-01 | Staff profiles per business: display name, title, calendar colour, free-text skills, branches worked at (≥1), bookable flag, active/inactive; optionally linked to one team membership. Deactivated, never deleted. |
| FR-012-02 | Regular weekly hours per person per branch: ISO weekday, start/end, optional break; within branch opening hours; no overlapping shifts for the same person (across branches).                                       |
| FR-012-03 | Date-specific roster (exception): a working shift at one branch or a day off; replaces the weekly hours for that date; one per person per date (BR-WF-01); no past dates.                                           |
| FR-012-04 | Leave requests: type, from/to (whole local days), reason; pending → approved / rejected, or cancelled; overlapping pending/approved requests refused; approver, timestamps and note recorded.                       |
| FR-012-05 | Self-service: a person linked to a profile sees their own schedule and requests/cancels their own leave (`leave.request`); approvers (`leave.approve`) may record leave on behalf of staff.                         |
| FR-012-06 | Approval: `leave.approve` over the person's branches; never one's own leave.                                                                                                                                        |
| FR-012-07 | Availability building block: working windows of a person on a local date (weekly hours, exceptions, breaks, approved leave, Asia/Karachi), as a pure TS function and an internal SQL function with identical rules. |
| FR-012-08 | Every change audited; writes rate-limited; branch scope enforced in the database.                                                                                                                                   |

## Acceptance criteria

| ID        | Criterion                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------- |
| AC-012-01 | Only `staff.manage` holders create/edit profiles, and only for branches in their scope; other businesses see nothing.   |
| AC-012-02 | Staff profiles are listed and edited on the Rosters & leave page.                                                       |
| AC-012-03 | A branch manager edits weekly hours of their branch; out-of-hours, inverted, break-outside and overlapping shifts fail. |
| AC-012-04 | A branch manager publishes and removes a date roster; duplicates and past dates are refused.                            |
| AC-012-05 | A provider requests leave for themselves only; overlapping requests are refused.                                        |
| AC-012-06 | A manager approves/rejects pending leave of their staff; approving one's own leave is refused.                          |
| AC-012-07 | Approved leave removes all working windows for the covered days.                                                        |
| AC-012-08 | All writes are audited (actor, business, resource).                                                                     |

## Decisions (delegated, D-13)

| ID     | Decision                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D12-1  | **Staff profiles live on the Rosters & leave page** (a "Staff profiles" card), not on `staff` ("Team & users"), which belongs to user management/invitations (FEAT-005/006). A profile can be linked to an existing membership; inviting people stays in FEAT-006.                               |
| D12-2  | Navigation: "Rosters & leave" is visible to `roster.manage`, `leave.approve`, `staff.view`, `staff.manage` **and `leave.request`** (self-service "My roster & leave", the prototype's provider "My schedule"). Every system role holds `leave.request`, so every member sees the item.           |
| D12-3  | Branch scope: a change that affects the whole person (profile, date exception — it overrides every branch — leave decisions and on-behalf requests) needs the permission at **every** branch the person works at, or business-wide. Weekly hours are per branch: `roster.manage` at that branch. |
| D12-4  | Nobody decides leave of a staff profile linked to themselves; another approver (e.g. the Business Admin) must.                                                                                                                                                                                   |
| D12-5  | Leave is whole days in the branch's local calendar (Asia/Karachi); part-day leave is deferred. "Today" is the business's local date; past dates cannot be booked as leave or exceptions.                                                                                                         |
| D12-6  | Skills are free-text tags (≤12) for now; structured service–staff skills are linked in FEAT-014 (FEAT-011 owns services).                                                                                                                                                                        |
| D12-7  | Read visibility: profiles, branches, hours and exceptions are visible to `availability.view` holders at the person's branch (receptionists/providers need them to book); leave requests are not (personal data).                                                                                 |
| D12-8  | Medical extended shifts and patient capacity (BR-WF-02, BR-WF-04) are deferred until business settings (FEAT-010) exist; the roster modal says so.                                                                                                                                               |
| D12-9  | The weekly-hours editor manages one shift per day per branch (the database supports split shifts); a warning shows when saving would collapse existing split shifts.                                                                                                                             |
| D12-10 | Local seed gains a DHA Phase 5 Branch Manager persona (`manager.dha@elmwood.test`) and links `provider@elmwood.test` to Dr. Hamza Qureshi and `reception@elmwood.test` to a non-bookable profile.                                                                                                |
