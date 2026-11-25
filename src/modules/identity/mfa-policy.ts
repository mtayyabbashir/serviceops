import { HIGH_PRIVILEGE, type PermissionCode } from '@/modules/access/permissions';

// Supabase types this as an open string union; only 'aal2' is meaningful for the gate.
export type AssuranceLevel = string | null | undefined;

/** D-07: admin MFA is enforced unless explicitly switched off (local development and tests only). */
export function adminMfaEnforced(value = process.env.ADMIN_MFA_ENFORCEMENT) {
  return value !== 'off';
}

export function holdsHighPrivilege(permissions: Iterable<PermissionCode>) {
  for (const p of permissions) if (HIGH_PRIVILEGE.has(p)) return true;
  return false;
}

/**
 * What the workspace must do before showing a page (AUTHENTICATION.md §6):
 *  - 'challenge': the person has an authenticator but this session hasn't passed the second step;
 *  - 'setup': MFA is mandatory for this person's permissions and no authenticator is set up yet;
 *  - 'ok'.
 */
export function mfaGate(input: {
  currentLevel: AssuranceLevel;
  nextLevel: AssuranceLevel;
  highPrivilege: boolean;
  enforced: boolean;
  onSecurityPage: boolean;
}): 'challenge' | 'setup' | 'ok' {
  if (input.nextLevel === 'aal2' && input.currentLevel !== 'aal2') return 'challenge';
  if (input.enforced && input.highPrivilege && input.nextLevel !== 'aal2' && !input.onSecurityPage)
    return 'setup';
  return 'ok';
}
