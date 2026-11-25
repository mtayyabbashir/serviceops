'use client';
import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { login, type LoginState } from '@/modules/identity/actions';

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  const [showPassword, setShowPassword] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.error) alertRef.current?.focus();
  }, [state]);

  return (
    <form action={action} noValidate>
      <h1>Sign in</h1>
      <p className="lead">Use the email address your business invited.</p>
      {notice && !state.error ? (
        <div className="info-box form-alert" role="status">
          {notice}
        </div>
      ) : null}
      {state.error ? (
        <div className="alert-strip form-alert" role="alert" tabIndex={-1} ref={alertRef} id="login-error">
          <Icon name="alert" size={16} />
          <span>{state.error}</span>
        </div>
      ) : null}
      <input type="hidden" name="next" value={next ?? ''} />
      <div className="field">
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          className="input"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          defaultValue={state.email ?? ''}
          aria-describedby={state.error ? 'login-error' : undefined}
          autoFocus
        />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <div className="password-wrap">
          <input
            id="password"
            className="input"
            name="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            required
            aria-describedby={state.error ? 'login-error' : undefined}
          />
          <button
            type="button"
            className="password-toggle"
            onClick={() => setShowPassword((v) => !v)}
            aria-pressed={showPassword}
            aria-controls="password"
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      <div className="auth-row">
        <span />
        <Link className="auth-link" href="/forgot-password">
          Forgot password?
        </Link>
      </div>
      <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
