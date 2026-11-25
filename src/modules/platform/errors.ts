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
  // Onboarding (FEAT-008b provision_tenant / platform_resend_owner_invitation)
  invalid_name: 'Enter the business name (2–120 characters).',
  business_name_reserved: 'This name is reserved. Choose the business’s own name.',
  business_name_taken: 'A business with this name already exists.',
  invalid_industry: 'Choose an industry from the list.',
  invalid_phone: 'Enter a valid phone number (digits, spaces, + ( ) -).',
  invalid_email: 'Enter a valid owner email address.',
  invalid_owner_name: 'Enter the owner’s name (first and last name at most 80 characters each).',
  owner_is_platform_admin:
    'A platform administrator can’t be the owner of a business. Invite the business’s own owner.',
  invalid_plan: 'Choose a plan.',
  invalid_branch_name: 'Enter the branch name (2–120 characters).',
  invalid_city: 'Enter the city (2–80 characters).',
  invalid_address: 'The address is too long or contains characters that aren’t allowed.',
  invalid_hours: 'Closing time must be after opening time.',
  invalid_service_name: 'Enter the service name (2–80 characters).',
  invalid_duration: 'The duration must be 5–600 minutes in steps of 5.',
  invalid_price: 'The price must be between Rs 0 and Rs 10,000,000.',
  invalid_resource_type: 'Choose a resource type.',
  not_configured: 'Invitations aren’t configured on this server. Please contact support.',
  try_again: 'Something changed at the same time. Please try again.',
  tenant_unavailable: 'This business is suspended or closed, so its owner can’t be invited.',
  owner_already_active: 'This business already has an active owner.',
  already_member: 'This person is already a member of the business.',
  invitation_pending: 'An invitation to this address is already pending.',
  resend_limit: 'This invitation has been sent 5 times. Wait for it to expire, then send a new one.',
  resend_too_soon: 'The invitation was sent less than 10 minutes ago. Please wait before resending.',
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
