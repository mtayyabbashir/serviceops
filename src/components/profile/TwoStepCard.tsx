'use client';
import Link from 'next/link';
import { useActionState, useState, useTransition } from 'react';
import { Badge, Button } from '@/components/ui/primitives';
import {
  confirmTotpEnrollment,
  removeFactor,
  startTotpEnrollment,
  type EnrollConfirmState,
  type EnrollStart,
} from '@/modules/identity/mfa-actions';

/** Factors are stored as "Authenticator 2026-12-08T10:15" (names must be unique); show the plain kind. */
const factorName = (name: string) =>
  /^Authenticator \d{4}-\d{2}-\d{2}T/.test(name) ? 'Authenticator app' : name;

export interface FactorView {
  id: string;
  name: string;
  createdAt: string;
}

export function TwoStepCard({
  factors,
  back,
  required,
  requiredMessage = 'Your role can manage sensitive business settings, so two-step verification is required. Set it up to continue.',
  keepLast = false,
  continueTo,
}: {
  factors: FactorView[];
  back: string;
  required: boolean;
  /** Text shown while set-up is required. */
  requiredMessage?: string;
  /** Hide "Remove" on the only authenticator (platform admins, D8-7). */
  keepLast?: boolean;
  /** Server-validated same-workspace return path after completing the authenticator setup. */
  continueTo?: string | null;
}) {
  const [enrollment, setEnrollment] = useState<EnrollStart | null>(null);
  const [starting, startTransition] = useTransition();
  const [confirm, confirmAction, confirming] = useActionState<EnrollConfirmState, FormData>(
    confirmTotpEnrollment,
    {},
  );

  if (confirm.done) {
    return (
      <div className="info-box" role="status">
        <p>
          Two-step verification is on. From now on you’ll enter a code from your authenticator app when you
          sign in.
        </p>
        {continueTo ? (
          <Link className="btn primary" href={continueTo}>
            Continue to requested page
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      {required && factors.length === 0 ? (
        <div className="alert-strip" role="alert">
          {requiredMessage}
        </div>
      ) : null}
      {factors.length > 0 ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px' }} aria-label="Your authenticators">
          {factors.map((f) => (
            <li key={f.id} className="setting-row">
              <span>
                <strong>{factorName(f.name)}</strong>
                <span>Added {new Date(f.createdAt).toLocaleDateString('en-PK')}</span>
              </span>
              <span className="head-btns">
                <Badge status="active" />
                {keepLast && factors.length <= 1 ? (
                  <span className="tiny muted">Required for platform access</span>
                ) : (
                  <form action={removeFactor}>
                    <input type="hidden" name="factorId" value={f.id} />
                    <input type="hidden" name="back" value={back} />
                    <button type="submit" className="btn sm danger">
                      Remove
                    </button>
                  </form>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="subtle">
          Add a second step to sign-in using an authenticator app such as Google Authenticator or Microsoft
          Authenticator.
        </p>
      )}

      {!enrollment?.factorId ? (
        <Button
          icon="shield"
          disabled={starting}
          onClick={() => startTransition(async () => setEnrollment(await startTotpEnrollment()))}
        >
          {starting
            ? 'Preparing…'
            : factors.length
              ? 'Add another authenticator'
              : 'Set up two-step verification'}
        </Button>
      ) : (
        <form action={confirmAction} noValidate>
          <p>1. Scan this QR code with your authenticator app.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- data: URI from Supabase Auth, no optimisation needed */}
          <img src={enrollment.qr} alt="QR code for your authenticator app" width={180} height={180} />
          <p className="subtle">
            Can’t scan? Enter this key: <code data-testid="totp-secret">{enrollment.secret}</code>
          </p>
          <p>2. Enter the 6-digit code it shows.</p>
          <input type="hidden" name="factorId" value={enrollment.factorId} />
          {confirm.error ? (
            <div className="alert-strip" role="alert" id="enroll-error">
              {confirm.error}
            </div>
          ) : null}
          <div className="field" style={{ maxWidth: 220 }}>
            <label htmlFor="enroll-code">Authentication code</label>
            <input
              id="enroll-code"
              name="code"
              className="input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              aria-describedby={confirm.error ? 'enroll-error' : undefined}
            />
          </div>
          <div className="section-gap" />
          <button type="submit" className="btn primary" disabled={confirming} aria-busy={confirming}>
            {confirming ? 'Verifying…' : 'Turn on two-step verification'}
          </button>
        </form>
      )}
      {enrollment?.error ? (
        <div className="alert-strip" role="alert">
          {enrollment.error}
        </div>
      ) : null}
    </div>
  );
}
