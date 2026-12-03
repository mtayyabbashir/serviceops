'use server';

import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { whatsappInput } from './schema';

export async function whatsappCommand(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = whatsappInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check settings and consent fields.' };
  const { tenant, key, payload } = parsed.data;
  const w = await requireWorkspace(tenant, `/app/${tenant}/marketing`);
  if (!w.permissions.has('messaging.manage')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('whatsapp_command', {
    p_tenant_id: w.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error)
    return {
      ok: false,
      error:
        error.message === 'stale_settings'
          ? 'Settings changed. Reload and retry.'
          : 'Operation refused. Check verified MFA, permissions and consent.',
    };
  revalidatePath(`/app/${tenant}/marketing`);
  return { ok: true };
}
