'use client';
import { useActionState, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { PASSWORD_MIN } from '@/modules/identity/password';
import { completeOnboarding, type OnboardingState } from '@/modules/invitations/accept-actions';

/** `/onboarding/password`: name + password after accepting an invitation (same policy as password reset). */
export function OnboardingPasswordForm({
  email,
  accountHint,
  next,
  firstName,
  lastName,
}: {
  /** Full address, only for password managers (hidden username field). */
  email: string;
  accountHint: string;
  next: string;
  firstName: string;
  lastName: string;
}) {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(completeOnboarding, {});
  const [show, setShow] = useState(false);
  const messages = [...(state.error ? [state.error] : []), ...(state.problems ?? [])];
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate>
      <h1>Set up your account</h1>
      <p className="lead">
        Welcome! Your account <strong data-testid="onboarding-account">{accountHint}</strong> is ready. Add
        your name and choose a password to finish.
      </p>
      {messages.length ? (
        <div className="alert-strip form-alert" role="alert" id="onboarding-error">
          <Icon name="alert" size={16} />
          <span>{messages.join(' ')}</span>
        </div>
      ) : null}
      <input type="hidden" name="next" value={next} />
      {/* Lets password managers store the new password under the right account. */}
      <input
        type="email"
        name="username"
        autoComplete="username"
        value={email}
        readOnly
        hidden
        aria-hidden="true"
      />
      <div className="form-grid">
        <div className="field">
          <label htmlFor="firstName">First name</label>
          <input
            id="firstName"
            className="input"
            name="firstName"
            autoComplete="given-name"
            defaultValue={firstName}
            maxLength={80}
            required
            aria-invalid={fe.firstName ? true : undefined}
            aria-describedby={fe.firstName ? 'firstName-error' : undefined}
          />
          {fe.firstName ? (
            <small id="firstName-error" className="field-error" role="alert">
              {fe.firstName}
            </small>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="lastName">Last name</label>
          <input
            id="lastName"
            className="input"
            name="lastName"
            autoComplete="family-name"
            defaultValue={lastName}
            maxLength={80}
            required
            aria-invalid={fe.lastName ? true : undefined}
            aria-describedby={fe.lastName ? 'lastName-error' : undefined}
          />
          {fe.lastName ? (
            <small id="lastName-error" className="field-error" role="alert">
              {fe.lastName}
            </small>
          ) : null}
        </div>
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <div className="password-wrap">
          <input
            id="password"
            className="input"
            name="password"
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN}
            aria-describedby={`password-hint${messages.length ? ' onboarding-error' : ''}`}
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
        <label htmlFor="confirm">Confirm password</label>
        <input
          id="confirm"
          className="input"
          name="confirm"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          required
          aria-invalid={fe.confirm ? true : undefined}
          aria-describedby={fe.confirm ? 'confirm-error' : messages.length ? 'onboarding-error' : undefined}
        />
        {fe.confirm ? (
          <small id="confirm-error" className="field-error" role="alert">
            {fe.confirm}
          </small>
        ) : null}
      </div>
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Saving…' : 'Save and continue'}
      </button>
    </form>
  );
}
