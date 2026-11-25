'use client';
import { useActionState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { acceptInvitation, type AcceptState } from '@/modules/invitations/accept-actions';

/** The Accept button of /invite/[token]: a POST, so opening the link alone changes nothing. */
export function AcceptInvitationForm({
  token,
  newAccount,
  signedInAs,
}: {
  token: string;
  newAccount: boolean;
  signedInAs: string | null;
}) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptInvitation, {});
  return (
    <form action={action}>
      {state.error ? (
        <div className="alert-strip form-alert" role="alert" data-testid="invite-error">
          <Icon name="alert" size={16} />
          <span>{state.error}</span>
        </div>
      ) : null}
      <p className="subtle small">
        {newAccount
          ? 'Next you’ll choose your password. You’ll use this email address to sign in.'
          : `You’re signed in as ${signedInAs}. Accepting adds this business to your account.`}
      </p>
      <input type="hidden" name="token" value={token} />
      <button
        type="submit"
        className="btn primary"
        disabled={pending}
        aria-busy={pending}
        data-testid="invite-accept"
      >
        {pending ? 'Accepting…' : 'Accept invitation'}
      </button>
    </form>
  );
}
