import type { Metadata } from 'next';
import { BranchesManager } from '@/components/settings/BranchesManager';
import { NoAccess } from '@/components/settings/NoAccess';
import { getTenantSettings, listVisibleBranches } from '@/modules/settings/repository';
import { getAssurance, requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Business branches' };

export default async function BranchesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/branches`);
  const canManage = workspace.permissions.has('branch.manage');
  if (!canManage && !workspace.permissions.has('branch.view'))
    return <NoAccess section="Business branches" />;

  const [visible, settings, assurance] = await Promise.all([
    listVisibleBranches(workspace.tenant.id),
    getTenantSettings(workspace.tenant.id),
    getAssurance(workspace.tenant.id),
  ]);
  // Review nit: say why changes are unavailable instead of a generic message.
  const readOnlyReason = visible.canManage
    ? undefined
    : canManage
      ? 'Your branch management access covers only your own branch. Adding or changing branches needs business-wide access.'
      : assurance.aal !== 'aal2'
        ? 'You can view the branches your role covers. Administrators must sign in with two-step verification to add or change branches.'
        : undefined;

  return (
    <BranchesManager
      tenant={tenant}
      branches={visible.branches}
      // Writes need branch.manage held business-wide (D10-3); the database enforces the same rule.
      canManage={visible.canManage}
      readOnlyReason={readOnlyReason}
      defaults={{
        opensAt: settings?.default_opens_at ?? '09:00',
        closesAt: settings?.default_closes_at ?? '20:00',
      }}
    />
  );
}
