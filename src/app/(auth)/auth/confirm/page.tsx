import type { Metadata } from 'next';
import Link from 'next/link';
import { ConfirmRecoveryButton } from '@/components/auth/ConfirmRecoveryButton';
import { confirmEmailLink } from '@/modules/identity/recovery-actions';
import { RECOVERY_MESSAGES, confirmLinkSchema } from '@/modules/identity/recovery-schema';

// Tokens in the URL must not leak to other sites through the Referer header (threat T10).
export const metadata: Metadata = {
  title: 'Continue',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * Email links land here. GET has no side effects, so security scanners that pre-open links can't
 * consume the one-time token; the token is verified only when the person presses Continue (POST).
 */
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const parsed = confirmLinkSchema.safeParse({ token_hash: params.token_hash, type: params.type });
  if (!parsed.success) {
    return (
      <>
        <h1>Link not valid</h1>
        <p className="lead">{RECOVERY_MESSAGES.linkInvalid}</p>
        <a className="btn primary" href="/forgot-password">
          Request a new link
        </a>
      </>
    );
  }
  const isRecovery = parsed.data.type === 'recovery';
  return (
    <form action={confirmEmailLink}>
      <h1>{isRecovery ? 'Reset your password' : 'Confirm your new email'}</h1>
      <p className="lead">
        {isRecovery
          ? 'Continue to choose a new password for your account.'
          : 'Continue to confirm the change of email address.'}
      </p>
      <input type="hidden" name="token_hash" value={parsed.data.token_hash} />
      <input type="hidden" name="type" value={parsed.data.type} />
      <ConfirmRecoveryButton />
      {isRecovery ? (
        <p className="subtle" style={{ marginTop: 18 }}>
          This link works once. If it has already been used,{' '}
          <Link className="auth-link" href="/reset-password">
            continue your existing reset session
          </Link>{' '}
          or{' '}
          <Link className="auth-link" href="/forgot-password">
            request a new email
          </Link>
          .
        </p>
      ) : null}
    </form>
  );
}
