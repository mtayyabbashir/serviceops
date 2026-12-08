import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { isModuleEnabled } from '@/modules/access/modules';
import { WORKSPACE_NAVIGATION, filterNavigation } from '@/modules/access/navigation';
import { getMyWorkspaces, requireWorkspace } from '@/modules/tenancy/context';

export default async function TenantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  // The layout checks identity, membership and the second sign-in step. The "set up MFA first"
  // redirect (D-07) is done by each PAGE, which knows exactly where it is: layouts are not re-run on
  // client-side navigations (review B2), and request headers don't reliably carry the current path.
  // Every workspace page must call requireWorkspace itself.
  const path = (await headers()).get('x-pathname') ?? `/app/${slug}`;
  const workspace = await requireWorkspace(slug, path, { allowMfaSetup: true });
  const navigation = filterNavigation(WORKSPACE_NAVIGATION, workspace.permissions);
  const pageTitles = {
    ...Object.fromEntries(navigation.flatMap((g) => g.items.map((i) => [i.id, i.title]))),
    profile: 'My profile & security',
    'quick-book': 'Quick booking',
  };
  const workspaceCount = (await getMyWorkspaces()).filter((w) => w.canAccess).length;
  return (
    <AppShell
      tenant={workspace.tenant}
      user={workspace.user}
      navigation={navigation}
      pageTitles={pageTitles}
      canCreateBooking={workspace.permissions.has('appointment.create')}
      canSwitchBusiness={workspaceCount > 1}
      showNotifications={isModuleEnabled('notifications')}
    >
      {children}
    </AppShell>
  );
}
