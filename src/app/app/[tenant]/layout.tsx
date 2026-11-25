import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { WORKSPACE_NAVIGATION, filterNavigation } from '@/modules/access/navigation';
import { getMyWorkspaces, getWorkspace, requireClaims } from '@/modules/tenancy/context';

export default async function TenantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  await requireClaims(`/app/${slug}`);
  const workspace = await getWorkspace(slug);
  if (!workspace) {
    // Member whose access is suspended → explain; anyone else → indistinguishable 404 (FR-003-07).
    const mine = (await getMyWorkspaces()).find((w) => w.slug === slug);
    if (mine && !mine.canAccess) redirect('/account/unavailable');
    notFound();
  }
  const navigation = filterNavigation(WORKSPACE_NAVIGATION, workspace.permissions);
  const pageTitles = Object.fromEntries(navigation.flatMap((g) => g.items.map((i) => [i.id, i.title])));
  const workspaceCount = (await getMyWorkspaces()).filter((w) => w.canAccess).length;
  return (
    <AppShell
      tenant={workspace.tenant}
      user={workspace.user}
      navigation={navigation}
      pageTitles={pageTitles}
      canCreateBooking={workspace.permissions.has('appointment.create')}
      canSwitchBusiness={workspaceCount > 1}
    >
      {children}
    </AppShell>
  );
}
