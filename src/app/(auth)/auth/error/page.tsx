import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sign-in problem' };

export default function AuthErrorPage() {
  return (
    <>
      <h1>Something went wrong</h1>
      <p className="lead">
        We couldn’t complete that sign-in step. The link may have expired or already been used.
      </p>
      <a className="btn primary" href="/login">
        Back to sign in
      </a>
    </>
  );
}
