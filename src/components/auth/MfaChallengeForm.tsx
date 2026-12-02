'use client';
import { useActionState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { verifyMfaLogin, type MfaLoginState } from '@/modules/identity/mfa-actions';
import { logout } from '@/modules/identity/actions';

export function MfaChallengeForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<MfaLoginState, FormData>(verifyMfaLogin, {});
  return (
    <>
      <form action={action} noValidate>
        <h1>Two-step verification</h1>
        <p className="lead">
          {next === '/reset-password'
            ? 'Your email was verified. To protect your account, enter the 6-digit code from your authenticator app before choosing a new password. This is not the code from your email.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        {state.error ? (
          <div className="alert-strip form-alert" role="alert" id="mfa-error">
            <Icon name="alert" size={16} />
            <span>{state.error}</span>
          </div>
        ) : null}
        <input type="hidden" name="next" value={next} />
        <div className="field">
          <label htmlFor="code">Authentication code</label>
          <input
            id="code"
            className="input"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
            aria-describedby={state.error ? 'mfa-error' : undefined}
          />
        </div>
        <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
          {pending ? 'Verifying…' : 'Verify'}
        </button>
      </form>
      <p className="subtle" style={{ marginTop: 18 }}>
        Lost your device? Ask your business administrator to reset your two-step verification.
      </p>
      <form action={logout}>
        <button type="submit" className="text-link">
          Use a different account
        </button>
      </form>
    </>
  );
}
