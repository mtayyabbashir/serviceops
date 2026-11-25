/** Maps the stable error keys raised by the FEAT-010 database functions to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to change this in your business.',
  rate_limited: 'Too many changes in a short time. Please wait a while and try again.',
  version_conflict: 'Someone else changed this in the meantime. Reload the page and try again.',
  invalid_name: 'Enter a name between 2 and 120 characters.',
  invalid_city: 'Enter a city between 2 and 80 characters.',
  invalid_phone: 'Enter a valid phone number (digits, spaces, + ( ) -).',
  invalid_email: 'Enter a valid email address.',
  invalid_address: 'Check the address (3 to 300 characters).',
  invalid_hours: 'Closing time must be after opening time.',
  invalid_status: 'Choose a valid status.',
  invalid_settings: 'Some settings are invalid. Reload the page and try again.',
  invalid_setting: 'One of the settings is outside the allowed range.',
  unknown_setting: 'Some settings are not recognised. Reload the page and try again.',
  settings_incomplete: 'Some settings are missing. Reload the page and try again.',
  deposit_percent_required: 'Enter a deposit percentage (at least 1%) when a deposit is required.',
  extended_shifts_medical_only: 'Extended shifts are available to healthcare businesses only.',
  business_name_reserved: 'This name is reserved. Choose a name that doesn’t include “ServiceOps”.',
  business_name_taken: 'Another business already uses this name. Choose a different one.',
  branch_name_taken: 'A branch with this name already exists in your business.',
  branch_not_found: 'This branch no longer exists. Reload the page.',
  branch_limit_reached: 'Your business has reached the limit of 100 branches.',
  last_active_branch:
    'This is your only active branch, so it can’t be suspended. Add or reactivate another branch first.',
};

export const DENIAL_KEYS = new Set(['forbidden']);

export function settingsErrorMessage(key: string): string {
  return MESSAGES[key] ?? 'Couldn’t save your changes. Please try again.';
}
