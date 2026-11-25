import type { Metadata } from 'next';
import { RolesManager, type RoleRow, type PermissionInfo } from '@/components/roles/RolesManager';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Roles & permissions' };

export default async function PermissionsPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/permissions`);
  const canView = workspace.permissions.has('role.view') || workspace.permissions.has('role.manage');
  if (!canView) {
    // FR-004-08: same no-access page as other restricted sections.
    return (
      <>
        <PageHead title="No access" subtitle="Roles & permissions" />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [rolesRes, catalogueRes, countsRes, grantableRes] = await Promise.all([
    supabase
      .from('roles')
      .select('id, tenant_id, key, name, description, scope, view_mode, status, version')
      .or(`tenant_id.is.null,tenant_id.eq.${workspace.tenant.id}`)
      .order('tenant_id', { ascending: true, nullsFirst: true })
      .order('name'),
    supabase
      .from('permissions')
      .select('code, module, description, is_high_privilege')
      .order('module')
      .order('code'),
    supabase.rpc('role_assignment_counts', { p_tenant_id: workspace.tenant.id }),
    supabase.rpc('my_grantable_permissions', { p_tenant_id: workspace.tenant.id }),
  ]);
  if (rolesRes.error || catalogueRes.error || countsRes.error || grantableRes.error) {
    throw new Error('Could not load roles');
  }
  const grantsRes = await supabase
    .from('role_permissions')
    .select('role_id, permission_code')
    .in(
      'role_id',
      rolesRes.data.map((r) => r.id),
    );
  if (grantsRes.error) throw new Error('Could not load roles');
  const grantable = grantableRes.data ?? [];

  const grants = new Map<string, string[]>();
  for (const g of grantsRes.data)
    grants.set(g.role_id, [...(grants.get(g.role_id) ?? []), g.permission_code]);
  const counts = new Map(countsRes.data.map((c) => [c.role_id, c.assigned]));

  const roles: RoleRow[] = rolesRes.data.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    system: r.tenant_id === null,
    scope: r.scope as RoleRow['scope'],
    viewMode: r.view_mode as RoleRow['viewMode'],
    status: r.status as RoleRow['status'],
    version: r.version,
    permissions: (grants.get(r.id) ?? []).sort(),
    assigned: counts.get(r.id) ?? 0,
  }));
  const catalogue: PermissionInfo[] = catalogueRes.data.map((p) => ({
    code: p.code,
    module: p.module,
    description: p.description,
    highPrivilege: p.is_high_privilege,
  }));

  return (
    <RolesManager
      tenant={tenant}
      roles={roles}
      catalogue={catalogue}
      canManage={grantable.includes('role.manage')}
      grantable={grantable}
    />
  );
}
