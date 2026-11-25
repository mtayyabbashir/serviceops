import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/LoginForm';

// `next` can carry an invitation link (/invite/<token>): never send it to other sites as a referrer.
export const metadata: Metadata = { title: 'Sign in', referrer: 'no-referrer' };

const NOTICES: Record<string, string> = {
  signed_out: 'You have been signed out.',
  expired: 'Your session has expired. Please sign in again.',
  password_changed: 'Your password was changed. Please sign in with your new password.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = typeof params.next === 'string' ? params.next : undefined;
  const reason = typeof params.reason === 'string' ? params.reason : undefined;
  return <LoginForm next={next} notice={reason ? NOTICES[reason] : undefined} />;
}
