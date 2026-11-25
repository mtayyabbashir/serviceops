import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OnboardingPasswordForm } from '@/components/auth/OnboardingPasswordForm';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isRecentRecovery } from '@/modules/identity/session';
import { maskEmail } from '@/modules/invitations/token';
import { getClaims } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Set up your account', referrer: 'no-referrer' };

/**
 * Last step for a new person after accepting an invitation (AUTHENTICATION.md §1): name and password.
 * Only reachable right after the one-time sign-in that acceptance performed (15-minute window).
 */
export default async function OnboardingPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const claims = await getClaims();
  if (!claims?.sub || !isRecentRecovery(claims as Record<string, unknown>))
    redirect('/forgot-password?expired=1');
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : undefined);
  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select('first_name, last_name')
    .eq('id', claims.sub)
    .maybeSingle();
  const email = typeof claims.email === 'string' ? claims.email : '';
  return (
    <OnboardingPasswordForm
      email={email}
      accountHint={maskEmail(email)}
      next={next}
      firstName={profile?.first_name ?? ''}
      lastName={profile?.last_name ?? ''}
    />
  );
}
