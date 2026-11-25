import type { Metadata } from 'next';
import { RosterManager } from '@/components/staff/RosterManager';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { WORKSPACE_NAVIGATION, filterNavigation, findNavItem } from '@/modules/access/navigation';
import { loadRosterData } from '@/modules/staff/repository';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Rosters & leave' };

export default async function RosterPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/roster`);
  if (!findNavItem(filterNavigation(WORKSPACE_NAVIGATION, workspace.permissions), 'roster')) {
    // Same no-access page as other restricted sections (FR-003-08).
    return (
      <>
        <PageHead title="No access" subtitle="Rosters & leave" />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }

  const data = await loadRosterData(workspace);
  const p = workspace.permissions;
  return (
    <RosterManager
      tenant={tenant}
      data={data}
      can={{
        viewStaff: p.has('staff.view'),
        manageStaff: p.has('staff.manage'),
        manageRoster: p.has('roster.manage'),
        approveLeave: p.has('leave.approve'),
        requestLeave: p.has('leave.request'),
      }}
    />
  );
}
