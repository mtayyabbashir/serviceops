import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { WORKSPACE_NAVIGATION, filterNavigation } from '@/modules/access/navigation';
import { PREVIEW_TENANT_SLUG, previewContext } from '@/modules/preview/preview';

export default async function TenantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ tenant: string }>;
}) {
  const { tenant } = await params;
  // Wave 0: only the data-free preview workspace exists. FEAT-002/003 resolve real tenants from memberships.
  if (tenant !== PREVIEW_TENANT_SLUG) notFound();
  const { permissions } = previewContext;
  const navigation = filterNavigation(WORKSPACE_NAVIGATION, permissions);
  const pageTitles = Object.fromEntries(navigation.flatMap((g) => g.items.map((i) => [i.id, i.title])));
  return (
    <AppShell
      tenant={previewContext.tenant}
      user={previewContext.user}
      navigation={navigation}
      pageTitles={pageTitles}
      canCreateBooking={permissions.has('appointment.create')}
    >
      {children}
    </AppShell>
  );
}
