'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { scheduleInput } from './schedule';

export async function saveSchedule(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = scheduleInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check frequency, time and timezone.' };
  const { tenant, key, payload } = parsed.data;
  const w = await requireWorkspace(tenant, `/app/${tenant}/analytics/schedules`);
  if (!w.permissions.has('analytics.view')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('report_schedule_command', {
    p_tenant_id: w.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error) {
    const messages: Record<string, string> = {
      verified_email_required: 'Verify your account email first.',
      stale_schedule: 'The schedule changed; reload and retry.',
      schedule_limit: 'A maximum of 25 schedules is supported per workspace.',
      no_report_scope: 'No reporting access to the selected branch.',
      invalid_schedule: 'Invalid time, frequency or IANA timezone.',
    };
    return {
      ok: false,
      error: messages[error.message] ?? 'Schedule refused. Check permissions and settings.',
    };
  }
  revalidatePath(`/app/${tenant}/analytics/schedules`);
  return { ok: true };
}
