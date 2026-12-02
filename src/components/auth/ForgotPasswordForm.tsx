'use client';
import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import {
  requestPasswordReset,
  verifyRecoveryCode,
  type CodeState,
  type ForgotState,
} from '@/modules/identity/recovery-actions';
import { RECOVERY_MESSAGES } from '@/modules/identity/recovery-schema';
import { formatRecoveryCountdown, secondsUntil } from '@/modules/identity/recovery-timing';

function useCountdown(deadline?: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [deadline]);
  return deadline ? secondsUntil(deadline, now) : 0;
}

function RecoveryNavigation() {
  return (
    <>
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

function RecoveryLocked({
  state,
  action,
  pending,
}: {
  state: ForgotState;
  action: (formData: FormData) => void;
  pending: boolean;
}) {
  const remaining = useCountdown(state.retryAt);
  return (
    <>
      <h1>Reset request limit reached</h1>
      <div className="alert-strip form-alert" role="status">
        <Icon name="alert" size={16} />
        <span>{RECOVERY_MESSAGES.requestLimited}</span>
      </div>
      <p className="lead">
        {remaining > 0 ? 'You can request a new reset email in:' : 'You can request a new reset email now.'}
      </p>
      {remaining > 0 ? (
        <p className="lead">
          <strong role="timer" aria-label="Time until you can try again">
            {formatRecoveryCountdown(remaining)}
          </strong>
        </p>
      ) : null}
      <form action={action}>
        <input type="hidden" name="email" value={state.email ?? ''} />
        <button
          type="submit"
          className="btn primary"
          disabled={remaining > 0 || pending}
          aria-busy={pending}
        >
          {pending ? 'Requesting…' : 'Try again'}
        </button>
      </form>
      <RecoveryNavigation />
    </>
  );
}

function RecoveryVerification({
  state,
  action,
  pending,
}: {
  state: ForgotState;
  action: (formData: FormData) => void;
  pending: boolean;
}) {
  const remaining = useCountdown(state.retryAt);
  const [codeState, codeAction, codePending] = useActionState<CodeState, FormData>(verifyRecoveryCode, {});
  return (
    <>
      <h1>Check your email</h1>
      <div className="info-box form-alert" role="status">
        {state.cooldown ? RECOVERY_MESSAGES.requestCooldown : RECOVERY_MESSAGES.sent}
      </div>
      <p className="lead">
        Open the reset link in your email, or verify using the six-digit code below. You only need one method.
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
            pattern="[0-9]{6}"
            maxLength={6}
            minLength={6}
            required
            aria-describedby={codeState.error ? 'code-hint code-error' : 'code-hint'}
          />
          <small id="code-hint" className="subtle">
            Enter the six-digit code from your latest reset email.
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
          Didn’t receive an email? Check spam first. A new reset email invalidates the previous code.
        </p>
        {remaining > 0 ? (
          <p className="subtle">
            Resend available in{' '}
            <strong role="timer" aria-label="Time until resend is available">
              {formatRecoveryCountdown(remaining)}
            </strong>
          </p>
        ) : (
          <p className="subtle" role="status">
            You can resend the email now.
          </p>
        )}
        <button
          type="submit"
          className="btn secondary"
          disabled={remaining > 0 || pending || codePending}
          aria-busy={pending}
        >
          {pending ? 'Requesting…' : 'Resend email'}
        </button>
      </form>
      <RecoveryNavigation />
    </>
  );
}

export function ForgotPasswordForm({ notice }: { notice?: string }) {
  const [state, action, pending] = useActionState<ForgotState, FormData>(requestPasswordReset, {});

  if (state.rateLimited) return <RecoveryLocked state={state} action={action} pending={pending} />;
  if (state.sent || state.cooldown)
    return <RecoveryVerification key={state.retryAt} state={state} action={action} pending={pending} />;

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
