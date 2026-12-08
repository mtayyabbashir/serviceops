'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';

type State = { ok?: boolean; message?: string; email?: string };
type Action = (state: State, data: FormData) => Promise<State>;

const RESEND_SECONDS = 60;

/** Seconds left until `deadline`; remount (via `key`) to restart it. */
function useCountdown(seconds: number) {
  const [deadline] = useState(() => Date.now() + seconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

function ResendCode({
  email,
  action,
  onSubmit,
  pending,
  onChangeEmail,
}: {
  email: string;
  action: (data: FormData) => void;
  onSubmit: () => void;
  pending: boolean;
  onChangeEmail: () => void;
}) {
  const left = useCountdown(RESEND_SECONDS);
  return (
    <form action={action} onSubmit={onSubmit} className="portal-resend">
      <input type="hidden" name="email" value={email} />
      <span className="subtle">Didn’t get it?</span>
      <button type="submit" className="text-link" disabled={left > 0 || pending}>
        {pending ? 'Sending…' : left > 0 ? `Resend code in ${left}s` : 'Resend code'}
      </button>
      <span className="subtle">·</span>
      <button type="button" className="text-link" onClick={onChangeEmail}>
        Use a different email
      </button>
    </form>
  );
}

function ErrorAlert({ message, id }: { message?: string; id: string }) {
  if (!message) return null;
  return (
    <div className="alert-strip form-alert portal-error" role="alert" id={id}>
      <Icon name="alert" size={16} />
      <span>{message}</span>
    </div>
  );
}

function Field({
  id,
  label,
  hint,
  hintId,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  hintId?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? (
        <small className="field-hint" id={hintId}>
          {hint}
        </small>
      ) : null}
    </div>
  );
}

function SubmitButton({ pending, label, busy }: { pending: boolean; label: string; busy: string }) {
  // Never gated on hydration: the forms post to server actions, so they also work before (or without) JS.
  return (
    <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
      {pending ? busy : label}
    </button>
  );
}

function EmailStep({
  action,
  onSubmit,
  pending,
  error,
  defaultEmail,
  title,
  lead,
  button,
  busy,
  footer,
}: {
  action: (data: FormData) => void;
  onSubmit: () => void;
  pending: boolean;
  error?: string;
  defaultEmail: string;
  title: string;
  lead: string;
  button: string;
  busy: string;
  footer: ReactNode;
}) {
  return (
    <form action={action} onSubmit={onSubmit}>
      <h1>{title}</h1>
      <p className="lead">{lead}</p>
      <ErrorAlert message={error} id="email-error" />
      <Field id="email" label="Email address">
        <input
          id="email"
          className="input"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={defaultEmail}
          aria-describedby={error ? 'email-error' : undefined}
          autoFocus
        />
      </Field>
      <SubmitButton pending={pending} label={button} busy={busy} />
      <div className="portal-auth-footer">{footer}</div>
    </form>
  );
}

/** Code + new password. Remounted per request and address, so an old error never sits above a new code. */
function ConfirmStep({
  email,
  confirm,
  texts,
}: {
  email: string;
  confirm: Action;
  texts: { codeLabel: string; passwordLabel: string; confirmButton: string; confirmBusy: string };
}) {
  const [state, action, pending] = useActionState(confirm, {});
  const error = state.message ? 'confirm-error' : '';
  return (
    <form action={action}>
      <input type="hidden" name="email" value={email} />
      <ErrorAlert message={state.message} id="confirm-error" />
      <Field id="code" label={texts.codeLabel} hint="The 6-digit code from the email." hintId="code-hint">
        <input
          id="code"
          className="input portal-code-input"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6,10}"
          maxLength={10}
          required
          autoFocus
          aria-describedby={('code-hint ' + error).trim()}
        />
      </Field>
      <Field id="password" label={texts.passwordLabel} hint="At least 12 characters." hintId="password-hint">
        <input
          id="password"
          className="input"
          name="password"
          type="password"
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
          required
          aria-describedby={('password-hint ' + error).trim()}
        />
      </Field>
      <SubmitButton pending={pending} label={texts.confirmButton} busy={texts.confirmBusy} />
    </form>
  );
}

/**
 * Two-step code flow shared by sign-up and password recovery: ask for the email, then show a clear
 * "check your email" step with the code and new password. The server answers the same for every
 * address (no account enumeration), so the confirmation says a code is sent "if" the address can use it.
 */
function CodeFlow({
  request,
  confirm,
  slug,
  texts,
}: {
  request: Action;
  confirm: Action;
  slug: string;
  texts: {
    title: string;
    lead: string;
    sendButton: string;
    codeLabel: string;
    passwordLabel: string;
    confirmButton: string;
    confirmBusy: string;
    eligibility: string;
    footer: ReactNode;
  };
}) {
  const [requestState, requestAction, requestPending] = useActionState(request, {});
  // The server echoes the normalised address on its neutral answer, so this also works when the form
  // was submitted before the page finished loading (progressive enhancement).
  const email = requestState.email ?? '';
  // "Use a different email" hides the answer it was clicked on; any newer answer shows again. While a
  // new request is pending the old answer stays hidden, so its address can't be used by mistake.
  const [dismissed, setDismissed] = useState<State | null>(null);
  const [sends, setSends] = useState(0);
  const sent = requestState.ok && requestState !== dismissed;

  if (!sent)
    return (
      <EmailStep
        action={requestAction}
        onSubmit={() => undefined}
        pending={requestPending}
        error={requestState === dismissed ? undefined : requestState.message}
        defaultEmail={email}
        title={texts.title}
        lead={texts.lead}
        button={texts.sendButton}
        busy="Sending…"
        footer={texts.footer}
      />
    );

  return (
    <>
      <h1>Check your email</h1>
      <div className="info-box form-alert portal-sent" role="status">
        <strong>{email}</strong>
        <br />
        {texts.eligibility} It can take a minute to arrive; check your spam or junk folder too.
      </div>
      <ConfirmStep key={sends + ':' + email} email={email} confirm={confirm} texts={texts} />
      <ResendCode
        key={sends}
        email={email}
        action={requestAction}
        onSubmit={() => setSends((n) => n + 1)}
        pending={requestPending}
        onChangeEmail={() => setDismissed(requestState)}
      />
      <div className="portal-auth-footer">
        <Link className="auth-link" href={'/portal/' + slug + '/login'}>
          Back to sign in
        </Link>
      </div>
    </>
  );
}

export function PortalSignupForm({
  slug,
  request,
  confirm,
}: {
  slug: string;
  request: Action;
  confirm: Action;
}) {
  return (
    <CodeFlow
      slug={slug}
      request={request}
      confirm={confirm}
      texts={{
        title: 'Create your account',
        lead: 'Enter your email address and we’ll send you a 6-digit code to verify it.',
        sendButton: 'Send verification code',
        codeLabel: 'Verification code',
        passwordLabel: 'Choose a password',
        confirmButton: 'Verify and create account',
        confirmBusy: 'Creating account…',
        eligibility:
          'If this email can register here, a 6-digit code is on its way. Already have an account? Sign in or reset your password instead.',
        footer: (
          <p>
            Already have an account?{' '}
            <Link className="auth-link" href={'/portal/' + slug + '/login'}>
              Sign in
            </Link>
          </p>
        ),
      }}
    />
  );
}

export function PortalRecoveryForm({
  slug,
  request,
  confirm,
}: {
  slug: string;
  request: Action;
  confirm: Action;
}) {
  return (
    <CodeFlow
      slug={slug}
      request={request}
      confirm={confirm}
      texts={{
        title: 'Reset your password',
        lead: 'Enter the email address of your customer account and we’ll send you a 6-digit recovery code.',
        sendButton: 'Send recovery code',
        codeLabel: 'Recovery code',
        passwordLabel: 'New password',
        confirmButton: 'Reset password',
        confirmBusy: 'Resetting…',
        eligibility: 'If a customer account uses this email, a 6-digit code is on its way.',
        footer: (
          <>
            <p>
              <Link className="auth-link" href={'/portal/' + slug + '/login'}>
                Back to sign in
              </Link>
            </p>
            <p className="subtle small">
              Staff, or an account with two-step verification?{' '}
              <a className="auth-link" href="/forgot-password">
                Use staff password recovery
              </a>
            </p>
          </>
        ),
      }}
    />
  );
}

export function PortalLoginForm({ slug, action }: { slug: string; action: Action }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit}>
      <h1>Sign in</h1>
      <p className="lead">Use the email address and password of your customer account.</p>
      <ErrorAlert message={state.message} id="login-error" />
      <Field id="email" label="Email address">
        <input
          id="email"
          className="input"
          name="email"
          type="email"
          autoComplete="email"
          required
          autoFocus
        />
      </Field>
      <div className="field">
        <div className="portal-label-row">
          <label htmlFor="password">Password</label>
          <Link className="auth-link small" href={'/portal/' + slug + '/forgot-password'}>
            Forgot password?
          </Link>
        </div>
        <input
          id="password"
          className="input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      <SubmitButton pending={pending} label="Sign in" busy="Signing in…" />
      <div className="portal-auth-footer">
        <p>
          New here?{' '}
          <Link className="auth-link" href={'/portal/' + slug + '/signup'}>
            Create an account
          </Link>
        </p>
      </div>
    </form>
  );
}
