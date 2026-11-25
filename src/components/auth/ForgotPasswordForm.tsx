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

  if (state.sent) {
    return (
      <>
        <h1>Check your email</h1>
        <div className="info-box form-alert" role="status">
          {RECOVERY_MESSAGES.sent}
        </div>
        <form action={codeAction} noValidate>
          <input type="hidden" name="email" value={state.email ?? ''} />
          {codeState.error ? (
            <div className="alert-strip form-alert" role="alert" id="code-error">
              <Icon name="alert" size={16} />
              <span>{codeState.error}</span>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="code">6-digit code (optional)</label>
            <input
              id="code"
              className="input"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              aria-describedby={codeState.error ? 'code-error' : undefined}
            />
          </div>
          <button type="submit" className="btn primary" disabled={codePending} aria-busy={codePending}>
            {codePending ? 'Checking…' : 'Use code'}
          </button>
        </form>
        <p style={{ marginTop: 18 }}>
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
        Enter your email address and we’ll send you a link and a code to choose a new password.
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
        {pending ? 'Sending…' : 'Send reset link'}
      </button>
      <p style={{ marginTop: 18 }}>
        <Link className="auth-link" href="/login">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
