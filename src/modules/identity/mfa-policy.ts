import { HIGH_PRIVILEGE, type PermissionCode } from '@/modules/access/permissions';

export function holdsHighPrivilege(permissions: Iterable<PermissionCode>) {
  for (const p of permissions) if (HIGH_PRIVILEGE.has(p)) return true;
  return false;
}

/**
 * What a workspace request must do first (AUTHENTICATION.md §6). Inputs come from the database
 * (`my_assurance`: verified JWT aal + auth.mfa_factors + the D-07 setting), never from cookie contents.
 *  - 'challenge': the person has an authenticator but this session hasn't passed the second step;
 *  - 'setup': this role requires MFA (D-07) and no authenticator is set up yet;
 *  - 'ok'.
 */
export function mfaGate(input: {
  aal: string | null | undefined;
  hasVerifiedFactor: boolean;
  setupRequired: boolean;
  onSecurityPage: boolean;
}): 'challenge' | 'setup' | 'ok' {
  if (input.hasVerifiedFactor && input.aal !== 'aal2') return 'challenge';
  if (input.setupRequired && !input.onSecurityPage) return 'setup';
  return 'ok';
}
