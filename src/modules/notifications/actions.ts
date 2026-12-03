'use server';

import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { notificationInput } from './schema';

export async function updateNotification(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = notificationInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Invalid notification action.' };
  const { tenant, payload } = parsed.data;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/notifications');
  const db = await createSupabaseServerClient();
  const result =
    payload.op === 'refresh'
      ? await db.rpc('notification_refresh', { p_tenant_id: w.tenant.id })
      : await db.rpc('notification_command', { p_tenant_id: w.tenant.id, p_payload: payload });
  if (result.error) return { ok: false, error: 'Unable to update notifications. Check your access.' };
  revalidatePath('/app/' + tenant + '/notifications');
  return { ok: true };
}
