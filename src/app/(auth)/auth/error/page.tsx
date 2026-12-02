import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Sign-in problem', referrer: 'no-referrer' };

export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const recovery = (await searchParams).recovery === '1';
  return (
    <>
      <h1>{recovery ? 'Reset link no longer valid' : 'Something went wrong'}</h1>
      <p className="lead">
        {recovery
          ? 'This link may have expired or already been used. If you verified it in this browser, continue your existing reset session. Otherwise request a fresh email.'
          : 'We couldn’t complete that sign-in step. The link may have expired or already been used.'}
      </p>
      {recovery ? (
        <>
          <Link className="btn primary" href="/reset-password">
            Continue password reset
          </Link>
          <p style={{ marginTop: 18 }}>
            <Link className="auth-link" href="/forgot-password">
              Request a new reset email
            </Link>
          </p>
        </>
      ) : null}
      <p style={{ marginTop: 18 }}>
        <Link className={recovery ? 'auth-link' : 'btn primary'} href="/login">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
