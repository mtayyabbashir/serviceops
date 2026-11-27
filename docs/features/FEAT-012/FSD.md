# FEAT-012: Functional specification

## Screen: Rosters & leave (`/app/[tenant]/roster`)

Port of the prototype `rosterPage()` with the same markup and classes (`page-head`, `grid three` stats, `card`, `data-table`, `info-box`, `modal`).

- **Head**: "Roster & shift management" for managers/approvers/staff viewers, "My roster & leave" otherwise. Actions: _Publish shift_ (`roster.manage`), _Request leave_ (`leave.request`, when the viewer has a linked active profile or can approve).
- **Stats**: bookable active staff; published date rosters (today on); upcoming approved absences (+ pending count).
- **Regular weekly shifts** (full width): one row per person × branch, Mon–Sun cells with shift and break, "Off" otherwise; _Edit regular shift_ opens the hours modal (7 rows: works?, start, end, break start, break end). Deviation from the prototype: a weekly grid replaces the start/end/day-off columns because hours now vary per day.
- **Date-specific roster**: employee (+ note), date, shift or "Day off", break, branch, _Edit_ / _Remove_. Extension/capacity columns are omitted (D12-8).
- **Leave & exceptions**: employee, dates, reason (+ type and decision note), status badge; _Approve_ · _Reject_ (approvers, not own, pending), _Cancel_ (own or approver; pending/approved, not ended); "Awaiting approval" for own pending requests. Reject asks for an optional note.
- **Staff profiles** (`staff.view`/`staff.manage`): avatar in the person's colour, title, skills pills, branches, linked team account, bookable, status, edit. _Add staff profile_ (`staff.manage`). Branch checkboxes outside the viewer's `staff.manage` scope are disabled (convenience; the database decides).
- Empty states via `DataTable`; errors from the database shown inside the open modal (`role="alert"`) or as an error toast; success toasts as in the prototype ("Daily roster published; future bookings use this schedule").

## Rules

BR-WF-01 (end > start, break inside, one date roster per person per date), BR-WF-03 (leave end ≥ start, approved leave blocks, own leave only), BR-WF-05 (deactivate, never delete), BR-WF-06 (branch hours bound shifts), BR-BK-05 (published roster overrides the weekly shift; day off, breaks and approved leave block). Limits: 12 skills × 40 chars, 20 branches, 500 profiles per business, leave ≤ 61 days, dates ≤ 12 months ahead.

## Roles (system)

| Role             | Sees                                                       | Can do                                                    |
| ---------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| Business Admin   | everything                                                 | everything except deciding own leave                      |
| Branch Manager   | staff of their branch; their leave                         | profiles/hours/exceptions/leave decisions in branch scope |
| Service Provider | colleagues at their branch (booking), own leave            | request/cancel own leave                                  |
| Receptionist     | staff/hours at their branch (booking), own leave if linked | request/cancel own leave if linked                        |
