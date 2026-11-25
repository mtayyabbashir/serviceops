/** Maps the stable error keys raised by the invitation RPCs (FEAT-006 TSD) to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to invite people to this business.',
  rate_limited: 'Too many invitation changes in a short time. Please wait a while and try again.',
  invalid_email: 'Enter a valid email address.',
  invalid_name: 'Names can be at most 80 characters and can’t contain special control characters.',
  invalid_message: 'The personal message can be at most 500 characters.',
  invalid_input: 'Something went wrong. Reload the page and try again.',
  invalid_role: 'That role isn’t available any more. Reload and choose another.',
  invalid_branch: 'Choose an active branch for this role.',
  branch_required: 'This role works in one branch. Choose the branch.',
  branch_not_covered: 'You can only invite people to branches you manage.',
  role_not_delegable:
    'You can only invite people with a role whose permissions you hold yourself. Choose another role.',
  already_member: 'This person is already a member of your business.',
  member_inactive:
    'This person’s access to your business is suspended or deactivated. Reactivate them instead of inviting them again.',
  invitation_pending: 'This email already has a pending invitation. Resend it from the list instead.',
  invitation_not_pending: 'This invitation is no longer pending. Reload the list.',
  resend_limit: 'This invitation was sent 5 times already. Revoke it and invite the person again.',
  resend_too_soon: 'This invitation was sent less than 10 minutes ago. Please wait before resending.',
};

/** Keys that mean "you may not do this" (audited as access denials, like role changes). */
export const INVITATION_DENIALS = new Set([
  'forbidden',
  'role_not_delegable',
  'branch_not_covered',
  'invalid_role',
]);

export function invitationErrorMessage(key: string): string {
  return MESSAGES[key] ?? 'Couldn’t update the invitation. Please try again.';
}
