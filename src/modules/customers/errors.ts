/** Maps the stable error keys raised by the customer RPCs (FEAT-013 TSD) to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to do this for this business.',
  rate_limited: 'Too many requests in a short time. Please wait a little and try again.',
  invalid_query: 'Type the full phone number or at least 2 letters of the name.',
  query_too_short: 'Type the full phone number or at least 2 letters of the name.',
  phone_incomplete: 'Type the full phone number or at least 2 letters of the name.',
  invalid_phone: 'Enter a valid Pakistani phone number, for example 0300 1234567.',
  invalid_name: 'Enter the customer’s full name (2 to 120 characters).',
  invalid_email: 'Enter a valid email address or leave it empty.',
  invalid_segment: 'Choose a customer segment.',
  invalid_tags: 'Use at most 10 tags of up to 30 characters each.',
  invalid_notes: 'Notes are too long (2,000 characters at most) or contain characters that aren’t allowed.',
  invalid_branch: 'The preferred branch no longer exists. Choose another one.',
  minimal_fields_only: 'Your role can only add a customer’s name, phone, email and messaging consent.',
  customer_archived: 'This customer is archived. Restore the record before editing it.',
  customer_anonymised: 'This customer’s personal data was erased, so the record can no longer change.',
  customer_version_conflict: 'This customer was changed by someone else. Reload and try again.',
  mfa_required:
    'Erasing customer data needs a session confirmed with two-step verification. Sign in again with your authenticator.',
};

export function customerErrorMessage(key: string | undefined | null): string {
  return (key && MESSAGES[key]) || 'Couldn’t complete the request. Please try again.';
}

/** Keys that mean "the caller may not do this" (recorded as access denials for high-privilege actions). */
export const DENIAL_KEYS: ReadonlySet<string> = new Set(['forbidden', 'mfa_required']);
