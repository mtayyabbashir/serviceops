'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { PASSWORD_MIN } from '@/modules/identity/password';
import { resetPassword, type ResetState } from '@/modules/identity/recovery-actions';

export function ResetPasswordForm({ accountHint }: { accountHint: string }) {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetPassword, {});
  const [show, setShow] = useState(false);
  if (state.savedWithSessionWarning) {
    return (
      <>
        <h1>Password saved</h1>
        <div className="alert-strip form-alert" role="status">
          <Icon name="alert" size={16} />
          <span>We couldn’t confirm that your other sessions ended.</span>
        </div>
        <Link className="btn primary" href="/app">
          Continue to ServiceOps
        </Link>
      </>
    );
  }
  const messages = [...(state.error ? [state.error] : []), ...(state.problems ?? [])];
  return (
    <form action={action} noValidate>
      <h1>Choose a new password</h1>
      <p className="lead">
        For the account <strong data-testid="reset-account">{accountHint}</strong>. After saving, you’ll be
        signed in here and signed out everywhere else.
      </p>
      {messages.length ? (
        <div className="alert-strip form-alert" role="alert" id="reset-error">
          <Icon name="alert" size={16} />
          <span>{messages.join(' ')}</span>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="password">New password</label>
        <div className="password-wrap">
          <input
            id="password"
            className="input"
            name="password"
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN}
            aria-describedby={`password-hint${messages.length ? ' reset-error' : ''}`}
            autoFocus
          />
          <button
            type="button"
            className="password-toggle"
            onClick={() => setShow((v) => !v)}
            aria-pressed={show}
            aria-controls="password"
          >
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <small id="password-hint" className="subtle">
          At least {PASSWORD_MIN} characters. A short sentence is easy to remember and hard to guess.
        </small>
      </div>
      <div className="field">
        <label htmlFor="confirm">Confirm new password</label>
        <input
          id="confirm"
          className="input"
          name="confirm"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          required
        />
      </div>
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Saving…' : 'Save new password'}
      </button>
    </form>
  );
}
