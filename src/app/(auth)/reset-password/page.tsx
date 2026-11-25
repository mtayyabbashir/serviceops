import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';
import { isRecentRecovery } from '@/modules/identity/session';
import { getAssurance, getClaims } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

/** j•••@example.com — shows which account the link opened, so nobody resets someone else's (m5). */
function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}•••@${domain}`;
}

export default async function ResetPasswordPage() {
  const claims = await getClaims();
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');
  const { aal, hasVerifiedFactor } = await getAssurance();
  if (hasVerifiedFactor && aal !== 'aal2') redirect('/login/mfa?next=%2Freset-password');
  const email = typeof claims.email === 'string' ? claims.email : '';
  return <ResetPasswordForm accountHint={maskEmail(email)} />;
}
