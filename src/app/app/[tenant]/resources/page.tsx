import type { Metadata } from 'next';
import { NoAccess } from '@/components/catalog/NoAccess';
import { ResourcesManager } from '@/components/catalog/ResourcesManager';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  getCatalogAccess,
  listBranches,
  listCatalogLabels,
  listResources,
} from '@/modules/catalog/repository';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Rooms & resources' };

export default async function ResourcesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/resources`);
  // D11-1: managers edit; front-desk staff (appointment.view) see their branch's resources.
  const canView =
    workspace.permissions.has('resource.manage') || workspace.permissions.has('appointment.view');
  if (!canView) return <NoAccess section="Rooms & resources" />;

  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  // RLS limits resources to branches where the viewer holds a role (D11-6).
  const [resources, branches, labels, access] = await Promise.all([
    listResources(supabase, tenantId),
    listBranches(supabase, tenantId),
    listCatalogLabels(supabase, tenantId),
    getCatalogAccess(supabase, tenantId),
  ]);

  return (
    <ResourcesManager
      tenant={tenant}
      resources={resources}
      branches={branches}
      resourceTypes={labels.resourceTypes}
      manageableBranchIds={workspace.permissions.has('resource.manage') ? access.resourceBranchIds : []}
      canCreateLabels={access.resourceLabelsOrg}
    />
  );
}
