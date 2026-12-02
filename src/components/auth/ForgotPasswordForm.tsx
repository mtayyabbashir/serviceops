'use client';
import Link from 'next/link';
import { useActionState } from 'react';
import { Icon } from '@/components/ui/Icon';
import {
  requestPasswordReset,
  verifyRecoveryCode,
  type CodeState,
  type ForgotState,
} from '@/modules/identity/recovery-actions';
import { RECOVERY_MESSAGES } from '@/modules/identity/recovery-schema';

export function ForgotPasswordForm({ notice }: { notice?: string }) {
  const [state, action, pending] = useActionState<ForgotState, FormData>(requestPasswordReset, {});
  const [codeState, codeAction, codePending] = useActionState<CodeState, FormData>(verifyRecoveryCode, {});

  if (state.sent || state.rateLimited) {
    return (
      <>
        <h1>{state.rateLimited ? 'Reset request limit reached' : 'Check your email'}</h1>
        <div className="info-box form-alert" role="status">
          {state.rateLimited ? RECOVERY_MESSAGES.requestLimited : RECOVERY_MESSAGES.sent}
        </div>
        <p className="lead">
          Open the reset link in your email, or verify using the code below. You only need one method.
        </p>
        <form action={codeAction}>
          <input type="hidden" name="email" value={state.email ?? ''} />
          {codeState.error ? (
            <div className="alert-strip form-alert" role="alert" id="code-error">
              <Icon name="alert" size={16} />
              <span>{codeState.error}</span>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="code">Email verification code</label>
            <input
              id="code"
              className="input"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="(?:[0-9]{6}|[0-9]{8})"
              maxLength={8}
              minLength={6}
              required
              aria-describedby={codeState.error ? 'code-hint code-error' : 'code-hint'}
            />
            <small id="code-hint" className="subtle">
              Enter the complete 6- or 8-digit code from your latest reset email.
            </small>
          </div>
          <button
            type="submit"
            className="btn primary"
            disabled={codePending || pending}
            aria-busy={codePending}
          >
            {codePending ? 'Verifying…' : 'Verify code'}
          </button>
        </form>
        <form action={action}>
          <input type="hidden" name="email" value={state.email ?? ''} />
          <p className="subtle" style={{ marginTop: 18 }}>
            Didn’t receive an email? Check spam first. Requesting another reset invalidates the previous code.
          </p>
          <button type="submit" className="text-link" disabled={pending || codePending} aria-busy={pending}>
            {pending ? 'Requesting…' : 'Request another reset email'}
          </button>
        </form>
        <p style={{ marginTop: 18 }}>
          <a className="auth-link" href="/forgot-password">
            Use a different email address
          </a>
        </p>
        <p>
          <Link className="auth-link" href="/login">
            Back to sign in
          </Link>
        </p>
      </>
    );
  }

  return (
    <form action={action} noValidate>
      <h1>Forgot your password?</h1>
      <p className="lead">
        Enter your email address to request a password reset. You can use the email link or verification code.
      </p>
      {notice ? (
        <div className="info-box form-alert" role="status">
          {notice}
        </div>
      ) : null}
      {state.error ? (
        <div className="alert-strip form-alert" role="alert" id="forgot-error">
          <Icon name="alert" size={16} />
          <span>{state.error}</span>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          className="input"
          name="email"
          type="email"
          autoComplete="username"
          required
          defaultValue={state.email ?? ''}
          aria-describedby={state.error ? 'forgot-error' : undefined}
          autoFocus
        />
      </div>
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Sending…' : 'Send reset email'}
      </button>
      <p style={{ marginTop: 18 }}>
        <Link className="auth-link" href="/login">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
