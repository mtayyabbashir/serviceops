'use server';

import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { campaignInput } from './schema';

export async function campaignCommand(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = campaignInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check the campaign fields and confirmation.' };
  const { tenant, key, payload } = parsed.data;
  const workspace = await requireWorkspace(tenant, '/app/' + tenant + '/campaigns');
  if (!workspace.permissions.has('messaging.manage')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('campaign_command', {
    p_tenant_id: workspace.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error) {
    const messages: Record<string, string> = {
      audience_changed_or_limit: 'Audience changed, is empty, or exceeds 500. Refresh the preview.',
      consent_required:
        'Customer must have recorded general marketing opt-in and explicit consent for their current email.',
      stale_campaign: 'Campaign changed. Refresh and retry.',
      stale_template: 'Template changed. Refresh and retry.',
      invalid_schedule: 'Choose a valid delivery time within 90 days.',
      invalid_template: 'Choose an active template.',
      forbidden: 'Permission and verified MFA are required.',
    };
    return { ok: false, error: messages[error.message] ?? 'Campaign operation refused.' };
  }
  revalidatePath('/app/' + tenant + '/campaigns');
  return { ok: true };
}
