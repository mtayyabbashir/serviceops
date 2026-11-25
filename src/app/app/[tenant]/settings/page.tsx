import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/settings/NoAccess';
import { SettingsForm } from '@/components/settings/SettingsForm';
import { getBusinessProfile } from '@/modules/settings/repository';
import { isMedicalIndustry } from '@/modules/settings/schema';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Business settings' };

export default async function SettingsPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/settings`);
  // settings.manage is high-privilege: under D-07 it only counts in a two-step-verified session.
  if (!workspace.permissions.has('settings.manage')) return <NoAccess section="Business settings" />;

  const business = await getBusinessProfile(workspace.tenant.id);
  if (!business) notFound();

  return (
    <SettingsForm
      tenant={tenant}
      version={business.settingsVersion}
      medical={isMedicalIndustry(business.industry)}
      identity={{
        name: business.name,
        logo: workspace.tenant.logo,
        industry: business.industry,
        plan: workspace.tenant.plan,
        status: business.status,
        slug: business.slug,
        timeZone: business.timeZone,
        currency: business.currency,
      }}
      profile={{
        name: business.name,
        contactPhone: business.contactPhone ?? '',
        contactEmail: business.contactEmail ?? '',
        address: business.address ?? '',
      }}
      settings={business.settings}
    />
  );
}
