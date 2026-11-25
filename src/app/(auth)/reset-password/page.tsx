import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';
import { isRecentRecovery } from '@/modules/identity/session';
import { getClaims } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

export default async function ResetPasswordPage() {
  const claims = await getClaims();
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');
  return <ResetPasswordForm />;
}
