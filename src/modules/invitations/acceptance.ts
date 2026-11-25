import { sameEmail } from './token';

/**
 * Acceptance decision (USER_ONBOARDING §3), kept free of framework code so every branch is unit-tested.
 * Role, tenant and branch never come from here: the database takes them from the invitation row.
 */
export type InvitationState = 'pending' | 'expired' | 'revoked' | 'accepted' | 'invalid';
export type AccountState = 'none' | 'needs_setup' | 'existing';

export type AcceptanceStep =
  /** Not pending: show the state page (no detail about the email or the business). */
  | { kind: 'state'; state: Exclude<InvitationState, 'pending'> }
  /** Signed in as someone else: ask them to sign out (the invitation is for another address). */
  | { kind: 'mismatch' }
  /** The address already has an account with a password or authenticator: sign in first, then accept. */
  | { kind: 'sign_in' }
  /** Signed in as the invited address: accept with this session (MFA step first if required). */
  | { kind: 'accept_with_session' }
  /** No usable account: create it (if needed) server-side, open a session, accept, then set a password. */
  | { kind: 'create_account'; create: boolean };

export function decideAcceptance(input: {
  state: InvitationState;
  accountState: AccountState | null;
  invitedEmail: string | null;
  sessionEmail: string | null;
}): AcceptanceStep {
  if (input.state !== 'pending') return { kind: 'state', state: input.state };
  if (input.sessionEmail) {
    return sameEmail(input.sessionEmail, input.invitedEmail)
      ? { kind: 'accept_with_session' }
      : { kind: 'mismatch' };
  }
  if (input.accountState === 'existing') return { kind: 'sign_in' };
  return { kind: 'create_account', create: input.accountState !== 'needs_setup' };
}

/** Results of public.accept_invitation (migration …_feat006_invitations.sql). */
export type AcceptResult =
  | 'accepted'
  | 'already_member'
  | 'invalid'
  | 'expired'
  | 'revoked'
  | 'used'
  | 'email_mismatch'
  | 'membership_inactive'
  | 'inviter_no_longer_authorised'
  | 'unavailable';

export const ACCEPT_MESSAGES: Record<Exclude<AcceptResult, 'accepted' | 'already_member'>, string> = {
  invalid: 'This invitation link isn’t valid. Check that you used the whole link from the email.',
  expired: 'This invitation has expired.',
  revoked: 'This invitation was withdrawn.',
  used: 'This invitation has already been used.',
  email_mismatch: 'This invitation was sent to a different email address.',
  membership_inactive:
    'Your access to this business is suspended or deactivated, so the invitation can’t be used. Contact the business administrator.',
  inviter_no_longer_authorised:
    'The person who invited you can no longer grant this access. Ask your administrator to resend the invitation.',
  unavailable: 'This invitation can’t be used at the moment.',
};
