import type { Metadata } from 'next';
import { CustomerLookup } from '@/components/customers/CustomerLookup';
import { CustomersManager } from '@/components/customers/CustomersManager';
import { Card, EmptyState, PageHead } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { customerStats, getCustomer, listCustomers, PAGE_SIZE } from '@/modules/customers/repository';
import {
  CUSTOMER_SEGMENTS,
  CUSTOMER_STATUSES,
  type CustomerSegment,
  type CustomerStatus,
} from '@/modules/customers/types';
import { getAssurance, requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Customers' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SCR-10 Customers (prototype `customersPage()` + `customerDetail()`), FEAT-013. */
export default async function CustomersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: SearchParams;
}) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/customers`);
  const can = (code: Parameters<typeof workspace.permissions.has>[0]) => workspace.permissions.has(code);

  if (!can('customer.view')) {
    // Booking-only roles (customer.search_minimal): minimal lookup and inline creation, no directory.
    if (can('customer.search_minimal'))
      return <CustomerLookup tenant={tenant} canCreate={can('customer.create')} />;
    return (
      <>
        <PageHead title="No access" subtitle="Customers" />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }

  const sp = await searchParams;
  const segment = one(sp.segment);
  const status = one(sp.status);
  const filters = {
    q: one(sp.q).slice(0, 60),
    segment: (CUSTOMER_SEGMENTS as readonly string[]).includes(segment)
      ? (segment as CustomerSegment)
      : 'all',
    status:
      status === 'all' || (CUSTOMER_STATUSES as readonly string[]).includes(status)
        ? ((status || 'active') as CustomerStatus | 'all')
        : 'active',
    page: Math.min(Math.max(Number.parseInt(one(sp.page), 10) || 1, 1), 10_000),
  } as const;
  const focusId = UUID.test(one(sp.customer)) ? one(sp.customer) : null;

  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  const [list, stats, branchesRes, focused, assurance] = await Promise.all([
    listCustomers(supabase, tenantId, filters),
    customerStats(supabase, tenantId),
    supabase.from('branches').select('id, name, status').eq('tenant_id', tenantId).order('name'),
    focusId ? getCustomer(supabase, tenantId, focusId) : Promise.resolve(null),
    getAssurance(tenantId),
  ]);
  if (branchesRes.error) throw new Error('Could not load branches');

  return (
    <CustomersManager
      // A new ?customer= target re-mounts the manager so its profile dialog opens.
      key={focused?.id ?? 'directory'}
      tenant={tenant}
      rows={list.rows}
      total={list.total}
      pageSize={PAGE_SIZE}
      filters={filters}
      stats={stats}
      branches={branchesRes.data.map((b) => ({ id: b.id, name: b.name, active: b.status === 'active' }))}
      focused={focused}
      perms={{
        create: can('customer.create'),
        update: can('customer.update'),
        export: can('customer.export'),
        erase: can('customer.delete'),
      }}
      sessionVerified={assurance.aal === 'aal2'}
    />
  );
}
