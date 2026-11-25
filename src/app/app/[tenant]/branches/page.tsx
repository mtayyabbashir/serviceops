import type { Metadata } from 'next';
import { BranchesManager } from '@/components/settings/BranchesManager';
import { NoAccess } from '@/components/settings/NoAccess';
import { getTenantSettings, listVisibleBranches } from '@/modules/settings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Business branches' };

export default async function BranchesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/branches`);
  const canManage = workspace.permissions.has('branch.manage');
  if (!canManage && !workspace.permissions.has('branch.view'))
    return <NoAccess section="Business branches" />;

  const [{ branches, organizationWide }, settings] = await Promise.all([
    listVisibleBranches(workspace.tenant.id),
    getTenantSettings(workspace.tenant.id),
  ]);

  return (
    <BranchesManager
      tenant={tenant}
      branches={branches}
      // Writes need branch.manage held business-wide (D10-3); the database enforces the same rule.
      canManage={canManage && organizationWide}
      defaults={{
        opensAt: settings?.default_opens_at ?? '09:00',
        closesAt: settings?.default_closes_at ?? '20:00',
      }}
    />
  );
}
