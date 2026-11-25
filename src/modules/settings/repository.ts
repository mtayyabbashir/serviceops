import 'server-only';
import { cache } from 'react';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { resolveSettings, type TenantSettings } from './schema';

/**
 * Typed business settings for later modules (booking reads slot size, hours, lead/cancel hours).
 * Reads with the caller's user-scoped client, so RLS applies: any active member of the business can
 * read them; anyone else gets null. Keys a business has not saved yet take their defaults.
 */
export const getTenantSettings = cache(async (tenantId: string): Promise<TenantSettings | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from('tenants').select('settings').eq('id', tenantId).maybeSingle();
  if (error) throw new Error(`tenant settings could not be read: ${error.code}`);
  return data ? resolveSettings(data.settings) : null;
});

export interface BusinessProfile {
  id: string;
  slug: string;
  name: string;
  industry: string;
  plan: string;
  status: string;
  timeZone: string;
  currency: string;
  contactPhone: string | null;
  contactEmail: string | null;
  address: string | null;
  settingsVersion: number;
  settings: TenantSettings;
}

export async function getBusinessProfile(tenantId: string): Promise<BusinessProfile | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from('tenants')
    .select(
      'id, slug, name, industry, plan, status, time_zone, currency, contact_phone, contact_email, address, settings_version, settings',
    )
    .eq('id', tenantId)
    .maybeSingle();
  if (error) throw new Error(`business profile could not be read: ${error.code}`);
  if (!data) return null;
  return {
    id: data.id,
    slug: data.slug,
    name: data.name,
    industry: data.industry,
    plan: data.plan,
    status: data.status,
    timeZone: data.time_zone,
    currency: data.currency,
    contactPhone: data.contact_phone,
    contactEmail: data.contact_email,
    address: data.address,
    settingsVersion: data.settings_version,
    settings: resolveSettings(data.settings),
  };
}

export interface BranchRow {
  id: string;
  name: string;
  city: string;
  address: string | null;
  phone: string | null;
  opensAt: string;
  closesAt: string;
  status: 'active' | 'suspended';
  version: number;
  members: number;
}

/**
 * Branches the caller may see on the Branches page: every branch for people holding `branch.view`
 * business-wide, otherwise only the active branches their branch-scoped grant covers (D10-4).
 */
export async function listVisibleBranches(tenantId: string): Promise<{
  branches: BranchRow[];
  /** `branch.manage` held business-wide (the only way branches can be changed, D10-3). */
  canManage: boolean;
}> {
  const supabase = await createSupabaseServerClient();
  const [scopeRes, manageRes, branchesRes, assignmentsRes] = await Promise.all([
    supabase.rpc('my_branch_scope', { p_tenant_id: tenantId, p_permission: 'branch.view' }),
    supabase.rpc('my_branch_scope', { p_tenant_id: tenantId, p_permission: 'branch.manage' }),
    supabase
      .from('branches')
      .select('id, name, city, address, phone, opens_at, closes_at, status, version')
      .eq('tenant_id', tenantId)
      .order('name'),
    // Team counts: only the assignments the caller may see under RLS (user.view scope).
    supabase.from('membership_roles').select('membership_id, branch_id').eq('tenant_id', tenantId),
  ]);
  if (scopeRes.error || manageRes.error || branchesRes.error || assignmentsRes.error)
    throw new Error('branches could not be read');
  const scope = scopeRes.data?.[0];
  const canManage = manageRes.data?.[0]?.organization_wide ?? false;
  const organizationWide = canManage || (scope?.organization_wide ?? false);
  // Branch-scoped branch.manage holders also see (but cannot change) the branches their grant covers.
  const allowed = new Set([...(scope?.branch_ids ?? []), ...(manageRes.data?.[0]?.branch_ids ?? [])]);

  const members = new Map<string, Set<string>>();
  for (const a of assignmentsRes.data ?? []) {
    if (!a.branch_id) continue;
    members.set(a.branch_id, (members.get(a.branch_id) ?? new Set()).add(a.membership_id));
  }
  const branches = (branchesRes.data ?? [])
    .filter((b) => organizationWide || allowed.has(b.id))
    .map((b) => ({
      id: b.id,
      name: b.name,
      city: b.city,
      address: b.address,
      phone: b.phone,
      opensAt: b.opens_at.slice(0, 5),
      closesAt: b.closes_at.slice(0, 5),
      status: b.status as BranchRow['status'],
      version: b.version,
      members: members.get(b.id)?.size ?? 0,
    }));
  return { branches, canManage };
}

/** True when the caller holds `permission` through an organization-scoped role in this business. */
export async function holdsBusinessWide(tenantId: string, permission: string): Promise<boolean> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('my_branch_scope', {
    p_tenant_id: tenantId,
    p_permission: permission,
  });
  if (error) throw new Error('permission scope could not be read');
  return data?.[0]?.organization_wide ?? false;
}
