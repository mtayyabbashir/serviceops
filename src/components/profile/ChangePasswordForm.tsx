'use client';
import { useActionState } from 'react';
import { PASSWORD_MIN } from '@/modules/identity/password';
import { changePassword, type ChangePasswordState } from '@/modules/profile/actions';

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(changePassword, {});
  const messages = [...(state.error ? [state.error] : []), ...(state.problems ?? [])];
  return (
    <form action={action} noValidate>
      {messages.length ? (
        <div className="alert-strip" role="alert" id="password-error">
          {messages.join(' ')}
        </div>
      ) : null}
      {state.done ? (
        <div className="info-box form-alert" role="status">
          Password changed. Your other devices have been signed out, and we’ve emailed you a confirmation.
        </div>
      ) : null}
      <div className="form-grid">
        <div className="field full">
          <label htmlFor="current">Current password</label>
          <input
            id="current"
            name="current"
            type="password"
            className="input"
            autoComplete="current-password"
            required
          />
        </div>
        <div className="field">
          <label htmlFor="new-password">New password</label>
          <input
            id="new-password"
            name="password"
            type="password"
            className="input"
            autoComplete="new-password"
            minLength={PASSWORD_MIN}
            required
            aria-describedby="new-password-hint"
          />
          <small id="new-password-hint" className="subtle">
            At least {PASSWORD_MIN} characters.
          </small>
        </div>
        <div className="field">
          <label htmlFor="confirm-password">Confirm new password</label>
          <input
            id="confirm-password"
            name="confirm"
            type="password"
            className="input"
            autoComplete="new-password"
            required
          />
        </div>
      </div>
      <div className="section-gap" />
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}
