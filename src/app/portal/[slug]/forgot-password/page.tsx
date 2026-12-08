import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requestPortalReset, confirmPortalReset } from '@/modules/portal/actions';
import { PortalAuthShell } from '@/components/portal/PortalAuthShell';
import { PortalRecoveryForm } from '@/components/portal/PortalAuthForms';

export const metadata: Metadata = { title: 'Reset password' };

export default async function PortalRecoveryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <PortalAuthShell businessName={data[0]!.name}>
      <PortalRecoveryForm
        slug={slug}
        request={requestPortalReset.bind(null, slug)}
        confirm={confirmPortalReset.bind(null, slug)}
      />
    </PortalAuthShell>
  );
}
