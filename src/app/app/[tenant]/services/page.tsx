import type { Metadata } from 'next';
import { NoAccess } from '@/components/catalog/NoAccess';
import { ServicesManager } from '@/components/catalog/ServicesManager';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  getCatalogAccess,
  listBranches,
  listCatalogLabels,
  listServices,
} from '@/modules/catalog/repository';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Services & pricing' };

export default async function ServicesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/services`);
  // D11-1: managers edit; front-desk staff (appointment.view) read the price list.
  const canView =
    workspace.permissions.has('service.manage') || workspace.permissions.has('appointment.view');
  if (!canView) return <NoAccess section="Services & pricing" />;

  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  const [services, branches, labels, access] = await Promise.all([
    listServices(supabase, tenantId),
    listBranches(supabase, tenantId),
    listCatalogLabels(supabase, tenantId),
    getCatalogAccess(supabase, tenantId),
  ]);

  return (
    <ServicesManager
      tenant={tenant}
      services={services}
      branches={branches}
      categories={labels.categories}
      resourceTypes={labels.resourceTypes}
      manageableBranchIds={workspace.permissions.has('service.manage') ? access.serviceBranchIds : []}
      canCreateLabels={access.serviceLabelsOrg}
    />
  );
}
