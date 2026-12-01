'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { importRows, slugSchema, previewSchema, retentionSchema } from './schema';

async function context(slug: string, permission: 'customer.create' | 'customer.update' | 'customer.view') {
  const w = await requireWorkspace(slug, '/app/' + slug + '/data-management');
  if (!w.permissions.has('settings.manage') || !w.permissions.has(permission)) return null;
  return { w, db: await createSupabaseServerClient() };
}
export async function importPreview(input: unknown) {
  const p = z.object({ tenant: slugSchema, rows: importRows }).safeParse(input);
  if (!p.success)
    return {
      ok: false as const,
      error: 'Check customer names, Pakistani phone numbers and optional emails.',
    };
  const c = await context(p.data.tenant, 'customer.create');
  if (!c) return { ok: false as const, error: 'Access denied.' };
  const r = await c.db.rpc('data_import_preview', { p_tenant_id: c.w.tenant.id, p_rows: p.data.rows });
  const v = previewSchema.safeParse(r.data);
  if (r.error || !v.success)
    return { ok: false as const, error: 'Preview refused. Check permissions and rate limits.' };
  return { ok: true as const, rows: v.data };
}
export async function importCommit(input: unknown) {
  const p = z.object({ tenant: slugSchema, key: z.uuid(), rows: importRows }).safeParse(input);
  if (!p.success) return { ok: false as const, error: 'Invalid batch.' };
  const c = await context(p.data.tenant, 'customer.create');
  if (!c) return { ok: false as const, error: 'Access denied.' };
  const r = await c.db.rpc('data_import_commit', {
    p_tenant_id: c.w.tenant.id,
    p_request_id: p.data.key,
    p_rows: p.data.rows,
  });
  if (r.error)
    return {
      ok: false as const,
      error:
        'Import refused. No rows committed. Revalidate the batch and check for duplicates or rate limits.',
    };
  revalidatePath('/app/' + p.data.tenant + '/data-management');
  revalidatePath('/app/' + p.data.tenant + '/customers');
  return { ok: true as const, id: r.data };
}
export async function saveRetention(input: unknown) {
  const p = z
    .object({
      tenant: slugSchema,
      days: z.number().int().min(90).max(3650),
      version: z.number().int().nonnegative(),
    })
    .safeParse(input);
  if (!p.success) return { ok: false as const, error: 'Enter 90–3650 days.' };
  const c = await context(p.data.tenant, 'customer.update');
  if (!c) return { ok: false as const, error: 'Access denied.' };
  const r = await c.db.rpc('data_retention_save', {
    p_tenant_id: c.w.tenant.id,
    p_days: p.data.days,
    p_version: p.data.version,
  });
  if (r.error)
    return { ok: false as const, error: 'Policy update refused. Refresh and check authorization.' };
  revalidatePath('/app/' + p.data.tenant + '/data-management');
  return { ok: true as const };
}
export async function previewRetention(tenant: string) {
  if (!slugSchema.safeParse(tenant).success) return { ok: false as const, error: 'Invalid business.' };
  const c = await context(tenant, 'customer.view');
  if (!c) return { ok: false as const, error: 'Access denied.' };
  const r = await c.db.rpc('data_retention_preview', { p_tenant_id: c.w.tenant.id });
  const v = retentionSchema.safeParse(r.data);
  if (r.error || !v.success) return { ok: false as const, error: 'Unable to review candidates.' };
  return { ok: true as const, data: v.data };
}
