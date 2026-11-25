'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getWorkspace } from '@/modules/tenancy/context';
import { catalogErrorMessage } from './errors';
import { removeSchema, saveResourceSchema, saveServiceSchema } from './schema';

export interface CatalogActionResult {
  ok: boolean;
  error?: string;
  /** remove*: what happened ('deleted', or 'archived'/'retired' when the record is referenced). */
  outcome?: string;
}

const SESSION_EXPIRED = 'Your session has expired. Please sign in again.';

/**
 * Shared preamble: verify the session with the Auth server (writes are sensitive) and resolve the
 * tenant from the caller's verified membership; never from client input. The database functions are
 * the authority for permissions, branch scope, validation, versioning, rate limits and audit.
 */
async function context(tenantSlug: string) {
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: SESSION_EXPIRED } as const;
  const workspace = await getWorkspace(tenantSlug);
  if (!workspace) return { error: catalogErrorMessage('forbidden') } as const;
  return { supabase, tenantId: workspace.tenant.id } as const;
}

/** Create or update a service (FR-011-01/02). */
export async function saveService(input: unknown): Promise<CatalogActionResult> {
  const parsed = saveServiceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const v = parsed.data;
  if (v.serviceId && !v.version) return { ok: false, error: catalogErrorMessage('version_conflict') };
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };

  const { error } = await ctx.supabase.rpc('save_service', {
    p_tenant_id: ctx.tenantId,
    p_service_id: v.serviceId as string,
    p_name: v.name,
    p_category: v.category,
    p_description: v.description,
    p_duration_minutes: v.durationMinutes,
    p_buffer_before_minutes: v.bufferBeforeMinutes,
    p_buffer_after_minutes: v.bufferAfterMinutes,
    p_price_paisa: v.price as number,
    p_deposit_paisa: v.deposit as number,
    p_online_bookable: v.onlineBookable,
    p_status: v.status,
    p_branch_ids: v.branchIds,
    p_resource_types: v.resourceTypes,
    p_expected_version: v.version as number,
  });
  if (error) return { ok: false, error: catalogErrorMessage(error.message) };
  revalidatePath(`/app/${v.tenant}/services`);
  return { ok: true };
}

/** Delete an unreferenced service, or archive it when bookings refer to it (BR-WF-05). */
export async function removeService(input: unknown): Promise<CatalogActionResult> {
  const parsed = removeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Something went wrong. Reload the page and try again.' };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { data, error } = await ctx.supabase.rpc('remove_service', {
    p_service_id: v.id,
    p_expected_version: v.version,
  });
  if (error) return { ok: false, error: catalogErrorMessage(error.message) };
  revalidatePath(`/app/${v.tenant}/services`);
  return { ok: true, outcome: data };
}

/** Create or update a resource in a branch the caller manages (FR-011-05). */
export async function saveResource(input: unknown): Promise<CatalogActionResult> {
  const parsed = saveResourceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const v = parsed.data;
  if (v.resourceId && !v.version) return { ok: false, error: catalogErrorMessage('version_conflict') };
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };

  const { error } = await ctx.supabase.rpc('save_resource', {
    p_tenant_id: ctx.tenantId,
    p_resource_id: v.resourceId as string,
    p_branch_id: v.branchId,
    p_name: v.name,
    p_resource_type: v.resourceType,
    p_capacity: v.capacity,
    p_status: v.status,
    p_notes: v.notes,
    p_expected_version: v.version as number,
  });
  if (error) return { ok: false, error: catalogErrorMessage(error.message) };
  revalidatePath(`/app/${v.tenant}/resources`);
  return { ok: true };
}

/** Delete an unreferenced resource, or retire it when bookings refer to it (BR-WF-05). */
export async function removeResource(input: unknown): Promise<CatalogActionResult> {
  const parsed = removeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Something went wrong. Reload the page and try again.' };
  const v = parsed.data;
  const ctx = await context(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { data, error } = await ctx.supabase.rpc('remove_resource', {
    p_resource_id: v.id,
    p_expected_version: v.version,
  });
  if (error) return { ok: false, error: catalogErrorMessage(error.message) };
  revalidatePath(`/app/${v.tenant}/resources`);
  return { ok: true, outcome: data };
}
