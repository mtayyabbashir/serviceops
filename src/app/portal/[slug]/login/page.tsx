import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { portalLogin } from '@/modules/portal/actions';
import { PortalAuthShell } from '@/components/portal/PortalAuthShell';
import { PortalLoginForm } from '@/components/portal/PortalAuthForms';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <PortalAuthShell businessName={data[0]!.name}>
      <PortalLoginForm slug={slug} action={portalLogin.bind(null, slug)} />
    </PortalAuthShell>
  );
}
