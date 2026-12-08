import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { PLATFORM_NAVIGATION, PLATFORM_PAGE_TITLES } from '@/modules/platform/navigation';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { getMyWorkspaces } from '@/modules/tenancy/context';
import { isModuleEnabled } from '@/modules/access/modules';

/** Platform console shell (prototype NAV.platform_admin). Every page also calls requirePlatformAdmin. */
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const path = (await headers()).get('x-pathname') ?? '/platform';
  const viewer = await requirePlatformAdmin(path, { allowSetup: true });
  const workspaces = (await getMyWorkspaces()).filter((w) => w.canAccess).length;
  return (
    <AppShell
      tenant={{
        slug: 'platform',
        name: 'ServiceOps Platform',
        logo: 'SO',
        industry: 'SaaS admin',
        plan: 'Console',
      }}
      user={{ email: viewer.email, name: viewer.name, roleLabel: 'Platform admin' }}
      navigation={PLATFORM_NAVIGATION.map((g) => ({
        label: g.label,
        // Platform pages of modules switched off for this deployment (D-15).
        items: g.items.filter(
          (i) =>
            !(i.id === 'plans' && !isModuleEnabled('billing')) &&
            !(i.id === 'support' && !isModuleEnabled('support')),
        ),
      })).filter((g) => g.items.length > 0)}
      pageTitles={PLATFORM_PAGE_TITLES}
      canCreateBooking={false}
      canSwitchBusiness={workspaces > 0}
      basePath="/platform"
      profileHref="/platform/security"
      crumbRoot="Platform"
    >
      {children}
    </AppShell>
  );
}
