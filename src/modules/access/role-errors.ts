/** Maps the stable error keys raised by the role RPCs (FEAT-004 TSD) to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to change roles in this business.',
  rate_limited: 'Too many role changes in a short time. Please wait a while and try again.',
  invalid_name: 'Role name must be between 3 and 60 characters.',
  invalid_description: 'Description is too long (300 characters at most).',
  invalid_input: 'Check the scope and workspace experience.',
  permissions_required: 'Select at least one permission.',
  unknown_permission: 'One of the selected permissions no longer exists. Reload and try again.',
  mobile_high_privilege:
    'Mobile-first roles can’t include high-privilege permissions. Remove them or choose the standard workspace.',
  role_name_reserved: 'That name belongs to a built-in role. Choose a different name.',
  role_name_taken: 'A role with this name already exists in your business.',
  role_archived: 'This role is archived. Restore it before editing.',
  role_version_conflict: 'This role was changed by someone else. Reload and try again.',
  role_scope_locked: 'The access scope can’t change while people are assigned to this role.',
  role_limit_reached: 'Your business has reached the limit of 50 active custom roles. Archive one first.',
  permission_not_delegable: 'You can only grant permissions you hold for the whole business.',
  role_exceeds_your_access:
    'This role includes permissions you don’t hold, so only someone with at least that access can change it.',
  role_in_use: 'This role is still assigned, so it can’t be archived. Reassign those people first.',
};

export function roleErrorMessage(key: string, details?: string | null): string {
  if (key === 'role_in_use' && details && /^\d+$/.test(details)) {
    const n = Number(details);
    return `This role is assigned to ${n} ${n === 1 ? 'person' : 'people'}, so it can’t be archived. Reassign them first.`;
  }
  return MESSAGES[key] ?? 'Couldn’t save the role. Please try again.';
}
