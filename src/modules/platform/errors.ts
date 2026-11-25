/** Maps the stable error keys raised by the platform RPCs (FEAT-008 TSD) to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'Only platform administrators with two-step verification can do this.',
  rate_limited: 'Too many changes in a short time. Please wait a while and try again.',
  invalid_input: 'Choose a valid plan and status.',
  invalid_reason:
    'The reason is too long (500 characters at most) or contains characters that aren’t allowed.',
  not_found: 'This business no longer exists.',
  tenant_version_conflict: 'This business was changed by someone else. Reload and try again.',
  status_transition_not_allowed: 'That status change isn’t allowed. Closed businesses can’t be changed.',
  reason_required: 'Give a reason (at least 5 characters) for suspending or closing a business.',
};

export function platformErrorMessage(key: string): string {
  return MESSAGES[key] ?? 'Couldn’t save the change. Please try again.';
}

/** Status changes the console offers (D8-2); the database enforces the same rule. */
export const ALLOWED_STATUS: Record<string, readonly string[]> = {
  trial: ['trial', 'active', 'suspended', 'closed'],
  active: ['active', 'suspended', 'closed'],
  suspended: ['suspended', 'active', 'closed'],
  closed: ['closed'],
};
