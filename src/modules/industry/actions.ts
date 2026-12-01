'use server';
import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { industryInput } from './schema';

export async function changeIndustry(input: unknown): Promise<{ ok: boolean; message: string }> {
  const parsed = industryInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Check the required fields and allowed values.' };
  const { tenant, key, payload } = parsed.data;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/verticals');
  const db = await createSupabaseServerClient();
  if (
    payload.op === 'check'
      ? !w.permissions.has('appointment.status.update')
      : !w.permissions.has('settings.manage')
  )
    return { ok: false, message: 'Access denied.' };
  const { error } = await db.rpc('industry_command', {
    p_tenant_id: w.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  const messages: Record<string, string> = {
    stale_settings: 'Settings changed; refresh.',
    stale_rule: 'Rule changed; refresh.',
    stale_check: 'Checklist changed; refresh.',
    checklist_locked: 'Checklist can only be changed before service starts.',
    invalid_checklist: 'Choose checks supported by the selected pack.',
    configure_pack_first: 'Save an industry pack first.',
  };
  if (error)
    return {
      ok: false,
      message: messages[error.message] ?? 'Operation refused. Check permissions and current version.',
    };
  for (const segment of [
    'verticals',
    'appointment-checklist',
    'appointments',
    'frontdesk',
    'calendar',
    'quick-book',
  ])
    revalidatePath('/app/' + tenant + '/' + segment);
  return { ok: true, message: 'Saved.' };
}
