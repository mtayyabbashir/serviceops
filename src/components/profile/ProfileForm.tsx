'use client';
import { useActionState } from 'react';
import { updateProfile, type ProfileState } from '@/modules/profile/actions';

export function ProfileForm({
  firstName,
  lastName,
  phone,
  email,
}: {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfile, {});
  return (
    <form action={action} noValidate>
      {state.error ? (
        <div className="alert-strip" role="alert">
          {state.error}
        </div>
      ) : null}
      {state.saved ? (
        <div className="info-box form-alert" role="status">
          Profile saved.
        </div>
      ) : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="first_name">First name</label>
          <input
            id="first_name"
            name="first_name"
            className="input"
            defaultValue={firstName}
            maxLength={80}
            autoComplete="given-name"
          />
        </div>
        <div className="field">
          <label htmlFor="last_name">Last name</label>
          <input
            id="last_name"
            name="last_name"
            className="input"
            defaultValue={lastName}
            maxLength={80}
            autoComplete="family-name"
          />
        </div>
        <div className="field">
          <label htmlFor="phone">Mobile number</label>
          <input
            id="phone"
            name="phone"
            className="input"
            defaultValue={phone}
            maxLength={20}
            inputMode="tel"
            autoComplete="tel"
          />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" className="input" value={email} readOnly aria-describedby="email-hint" />
          <small id="email-hint" className="subtle">
            Ask your administrator if your email address needs to change.
          </small>
        </div>
      </div>
      <div className="section-gap" />
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  );
}
