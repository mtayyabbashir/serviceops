import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MfaChallengeForm } from '@/components/auth/MfaChallengeForm';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { getAssurance, requireClaims } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Two-step verification' };

export default async function MfaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = safeNextPath((await searchParams).next);
  await requireClaims(next);
  const { currentLevel, nextLevel } = await getAssurance();
  if (nextLevel !== 'aal2' || currentLevel === 'aal2') redirect(next);
  return <MfaChallengeForm next={next} />;
}
