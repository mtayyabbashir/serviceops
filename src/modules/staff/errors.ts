/** Maps the stable error keys raised by the FEAT-012 database functions to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to make this change for this person.',
  rate_limited: 'Too many changes in a short time. Please wait a while and try again.',
  invalid_input: 'Some details are not valid. Check the form and try again.',
  invalid_name: 'Name must be between 2 and 80 characters (title up to 80).',
  invalid_skills: 'Use at most 12 skills, each up to 40 characters.',
  branch_required: 'Select at least one branch.',
  branch_out_of_scope: 'You can only assign branches you manage.',
  invalid_branch: 'One of the selected branches no longer exists. Reload and try again.',
  invalid_member: 'That team member can’t be linked. Choose an active member of this business.',
  member_self_link:
    'You can’t link or unlink your own team account. Ask another administrator to make this change.',
  member_change_has_leave:
    'This profile has leave history, so its team account can’t change. Create a new profile instead.',
  leave_in_past: 'This request is for dates that have already passed, so it can’t be decided.',
  member_already_linked: 'That team member is already linked to another staff profile.',
  staff_limit_reached: 'Your business has reached the limit of 500 staff profiles.',
  staff_version_conflict: 'This staff profile was changed by someone else. Reload and try again.',
  staff_not_at_branch: 'This person doesn’t work at that branch. Add the branch to their profile first.',
  invalid_hours: 'Check the times: the shift must end after it starts, and a break must be inside the shift.',
  outside_branch_hours: 'Shifts must be within the branch’s opening hours.',
  shift_overlap: 'These hours overlap another shift of the same person (at this or another branch).',
  date_in_past: 'Dates in the past can’t be changed.',
  date_too_far: 'Choose a date within the next 12 months.',
  exception_exists: 'A date-specific roster already exists for this person on that date. Edit it instead.',
  exception_version_conflict: 'This roster entry was changed by someone else. Reload and try again.',
  staff_inactive: 'This staff profile is inactive.',
  invalid_reason: 'Enter a reason (2 to 300 characters).',
  invalid_dates: 'Leave end can’t be before the start.',
  leave_too_long: 'A single leave request can cover at most 61 days.',
  leave_overlap: 'This overlaps another pending or approved leave request for the same person.',
  leave_not_pending: 'This request has already been decided.',
  leave_not_cancellable: 'This request can no longer be cancelled.',
  leave_version_conflict: 'This request was changed by someone else. Reload and try again.',
  cannot_decide_own_leave: 'You can’t approve or reject your own leave. Another approver must decide it.',
};

export function staffErrorMessage(key: string): string {
  return MESSAGES[key] ?? 'Couldn’t save the change. Please try again.';
}

export const STAFF_ERROR_KEYS = Object.keys(MESSAGES);
