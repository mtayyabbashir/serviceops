import type { Metadata } from 'next';
import { TwoStepCard } from '@/components/profile/TwoStepCard';
import { Card, PageHead } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/modules/platform/context';

export const metadata: Metadata = { title: 'Two-step verification' };

/** FR-008-03 / D8-1: the only console page available before an authenticator is enrolled. */
export default async function PlatformSecurityPage() {
  await requirePlatformAdmin('/platform/security', { allowSetup: true });
  const supabase = await createSupabaseServerClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verified = (factors?.totp ?? [])
    .filter((f) => f.status === 'verified')
    .map((f) => ({ id: f.id, name: f.friendly_name ?? 'Authenticator app', createdAt: f.created_at }));
  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Two-step verification"
        subtitle="Platform administrators must use a code from their phone in addition to their password."
      />
      <Card title="Two-step verification" subtitle="Required for every platform administrator">
        <TwoStepCard
          factors={verified}
          back="/platform"
          required={verified.length === 0}
          requiredMessage="Platform administrators must use two-step verification. Set it up to open the console."
          keepLast
          continueTo="/platform"
        />
      </Card>
    </>
  );
}
