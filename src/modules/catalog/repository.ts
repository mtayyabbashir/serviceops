/**
 * Typed catalogue reads (FEAT-011). The Supabase client is injected and must be the USER-scoped client:
 * RLS decides what the caller sees (services business-wide; resources only in the caller's branches).
 * FEAT-014 (booking & availability) uses `listServices`, `getService` and `listResources`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { CatalogResource, CatalogService, ResourceStatus, ServiceStatus } from './service';

type Client = SupabaseClient<Database>;

const SERVICE_COLUMNS = `id, name, category_id, description, duration_minutes, buffer_before_minutes,
  buffer_after_minutes, price_paisa, deposit_paisa, online_bookable, status, version,
  service_categories (name),
  service_branches (branch_id),
  service_resource_requirements (resource_type_id, quantity, resource_types (name))`;

const RESOURCE_COLUMNS =
  'id, branch_id, name, resource_type_id, capacity, status, notes, version, resource_types (name)';

export class CatalogReadError extends Error {}

interface ServiceRow {
  id: string;
  name: string;
  category_id: string;
  description: string | null;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  price_paisa: number;
  deposit_paisa: number | null;
  online_bookable: boolean;
  status: string;
  version: number;
  service_categories: { name: string } | null;
  service_branches: { branch_id: string }[];
  service_resource_requirements: {
    resource_type_id: string;
    quantity: number;
    resource_types: { name: string } | null;
  }[];
}

interface ResourceRow {
  id: string;
  branch_id: string;
  name: string;
  resource_type_id: string;
  capacity: number;
  status: string;
  notes: string | null;
  version: number;
  resource_types: { name: string } | null;
}

function toService(r: ServiceRow): CatalogService {
  return {
    id: r.id,
    name: r.name,
    categoryId: r.category_id,
    category: r.service_categories?.name ?? '',
    description: r.description,
    durationMinutes: r.duration_minutes,
    bufferBeforeMinutes: r.buffer_before_minutes,
    bufferAfterMinutes: r.buffer_after_minutes,
    pricePaisa: Number(r.price_paisa),
    depositPaisa: r.deposit_paisa === null ? null : Number(r.deposit_paisa),
    onlineBookable: r.online_bookable,
    status: r.status as ServiceStatus,
    version: r.version,
    branchIds: r.service_branches.map((b) => b.branch_id).sort(),
    requirements: r.service_resource_requirements
      .map((q) => ({
        resourceTypeId: q.resource_type_id,
        resourceType: q.resource_types?.name ?? '',
        quantity: q.quantity,
      }))
      .sort((a, b) => a.resourceType.localeCompare(b.resourceType)),
  };
}

function toResource(r: ResourceRow): CatalogResource {
  return {
    id: r.id,
    branchId: r.branch_id,
    name: r.name,
    resourceTypeId: r.resource_type_id,
    resourceType: r.resource_types?.name ?? '',
    capacity: r.capacity,
    status: r.status as ResourceStatus,
    notes: r.notes,
    version: r.version,
  };
}

/** Services of a business, ordered by name. `activeOnly` hides archived services. */
export async function listServices(
  client: Client,
  tenantId: string,
  opts: { activeOnly?: boolean; branchId?: string } = {},
): Promise<CatalogService[]> {
  let query = client.from('services').select(SERVICE_COLUMNS).eq('tenant_id', tenantId).order('name');
  if (opts.activeOnly) query = query.eq('status', 'active');
  const { data, error } = await query.overrideTypes<ServiceRow[], { merge: false }>();
  if (error) throw new CatalogReadError(`services: ${error.code}`);
  const services = data.map(toService);
  return opts.branchId ? services.filter((s) => s.branchIds.includes(opts.branchId!)) : services;
}

/** One service with duration, buffers, branches and requirements; null if not visible. */
export async function getService(
  client: Client,
  tenantId: string,
  serviceId: string,
): Promise<CatalogService | null> {
  const { data, error } = await client
    .from('services')
    .select(SERVICE_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', serviceId)
    .maybeSingle()
    .overrideTypes<ServiceRow, { merge: false }>();
  if (error) throw new CatalogReadError(`service: ${error.code}`);
  return data ? toService(data) : null;
}

/** Resources visible to the caller (their branches), ordered by name; optionally one branch / bookable only. */
export async function listResources(
  client: Client,
  tenantId: string,
  opts: { branchId?: string; bookableOnly?: boolean } = {},
): Promise<CatalogResource[]> {
  let query = client.from('resources').select(RESOURCE_COLUMNS).eq('tenant_id', tenantId).order('name');
  if (opts.branchId) query = query.eq('branch_id', opts.branchId);
  if (opts.bookableOnly) query = query.eq('status', 'active');
  const { data, error } = await query.overrideTypes<ResourceRow[], { merge: false }>();
  if (error) throw new CatalogReadError(`resources: ${error.code}`);
  return data.map(toResource);
}

/** Names of the business's resource types and service categories (form suggestions). */
export async function listCatalogLabels(client: Client, tenantId: string) {
  const [types, categories] = await Promise.all([
    client.from('resource_types').select('name').eq('tenant_id', tenantId).order('name'),
    client.from('service_categories').select('name').eq('tenant_id', tenantId).order('name'),
  ]);
  if (types.error || categories.error) throw new CatalogReadError('labels');
  return {
    resourceTypes: types.data.map((t) => t.name),
    categories: categories.data.map((c) => c.name),
  };
}

/** Branches where the caller may manage services / resources (UI convenience; the RPCs re-check). */
export async function getCatalogAccess(client: Client, tenantId: string) {
  const { data, error } = await client.rpc('my_catalog_access', { p_tenant_id: tenantId });
  if (error) throw new CatalogReadError(`access: ${error.code}`);
  const row = data?.[0];
  return {
    serviceBranchIds: row?.service_branch_ids ?? [],
    resourceBranchIds: row?.resource_branch_ids ?? [],
    /** May create new categories / resource types (organization-wide holders only, D11-15). */
    serviceLabelsOrg: row?.service_labels_org ?? false,
    resourceLabelsOrg: row?.resource_labels_org ?? false,
  };
}

/** Branches of the business (id, name, status) for labels and pickers. */
export async function listBranches(client: Client, tenantId: string) {
  const { data, error } = await client
    .from('branches')
    .select('id, name, status')
    .eq('tenant_id', tenantId)
    .order('name');
  if (error) throw new CatalogReadError(`branches: ${error.code}`);
  return data;
}
