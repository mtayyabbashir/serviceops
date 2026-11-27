import type { Metadata } from 'next';
import { ChangePasswordForm } from '@/components/profile/ChangePasswordForm';
import { ProfileForm } from '@/components/profile/ProfileForm';
import { TwoStepCard } from '@/components/profile/TwoStepCard';
import { Card, PageHead } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { safeMfaReturnPath } from '@/modules/identity/mfa-return';
import { getAssurance, requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'My profile & security' };

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/profile`, { allowMfaSetup: true });
  const supabase = await createSupabaseServerClient();
  const [{ data: profile }, { data: factors }] = await Promise.all([
    supabase
      .from('profiles')
      .select('first_name, last_name, phone')
      .eq('id', workspace.user.id)
      .maybeSingle(),
    supabase.auth.mfa.listFactors(),
  ]);
  const verified = (factors?.totp ?? [])
    .filter((f) => f.status === 'verified')
    .map((f) => ({ id: f.id, name: f.friendly_name ?? 'Authenticator app', createdAt: f.created_at }));
  const query = await searchParams;
  const required = query.mfa === 'required' || (await getAssurance(workspace.tenant.id)).setupRequired;
  const continueTo = safeMfaReturnPath(query.next, tenant);

  return (
    <>
      <PageHead title="My profile & security" subtitle={workspace.user.email} />
      <Card title="Profile" subtitle="How your name and number appear to your team">
        <ProfileForm
          firstName={profile?.first_name ?? ''}
          lastName={profile?.last_name ?? ''}
          phone={profile?.phone ?? ''}
          email={workspace.user.email}
        />
      </Card>
      <div className="section-gap" />
      <section id="security" aria-label="Security">
        <Card title="Two-step verification" subtitle="A code from your phone in addition to your password">
          <TwoStepCard
            factors={verified}
            back={`/app/${tenant}/profile`}
            required={required}
            continueTo={continueTo}
          />
        </Card>
        <div className="section-gap" />
        <Card title="Password" subtitle="Changing it signs you out on your other devices">
          <ChangePasswordForm />
        </Card>
      </section>
    </>
  );
}
