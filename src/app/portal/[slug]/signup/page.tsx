import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { registerEmail, verifyRegistration } from '@/modules/portal/actions';
import { PortalAuthShell } from '@/components/portal/PortalAuthShell';
import { PortalSignupForm } from '@/components/portal/PortalAuthForms';

export const metadata: Metadata = { title: 'Create account' };

export default async function SignupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <PortalAuthShell businessName={data[0]!.name}>
      <PortalSignupForm
        slug={slug}
        request={registerEmail.bind(null, slug)}
        confirm={verifyRegistration.bind(null, slug)}
      />
    </PortalAuthShell>
  );
}
