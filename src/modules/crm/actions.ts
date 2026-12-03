'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { crmInput } from './schema';

export async function crmCommand(input: unknown): Promise<{ ok: boolean; id?: string; error?: string }> {
  const parsed = crmInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check the required CRM fields.' };
  const { tenant, key, payload } = parsed.data;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/leads`);
  if (!workspace.permissions.has('lead.manage')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc('crm_command', {
    p_tenant_id: workspace.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error) {
    const messages: Record<string, string> = {
      forbidden: 'You do not have permission for this operation.',
      stale_lead: 'The lead has changed. Refresh and try again.',
      stale_or_closed_lead: 'The lead is closed or has changed.',
      invalid_contact: 'Enter a valid name, Pakistani phone number and email.',
      invalid_assignee: 'Select an active CRM team member.',
      invalid_stage: 'Select an active stage.',
      stage_in_use: 'Move open leads out of the stage and keep at least one active stage.',
      customer_match_required: 'An existing customer uses this phone. Select the matching record explicitly.',
      customer_mismatch: 'The selected customer does not match the lead phone.',
      invalid_phone: 'A valid Pakistani phone number is required to create a customer.',
      staff_conflict: 'The provider is already booked.',
      resource_conflict: 'The required resource is not available.',
      outside_staff_roster: 'Choose a time within the provider roster.',
      outside_branch_hours: 'Choose a time within the branch opening hours.',
      invalid_assignment: 'The service or provider is not assigned to this branch.',
      invalid_due_date: 'Choose a future date within one year.',
      invalid_lead_transition: 'This operation is not valid for the current lead status.',
    };
    return {
      ok: false,
      error: messages[error.message] ?? 'Operation refused. Check details and permissions.',
    };
  }
  for (const page of ['leads', 'customers', 'appointments', 'calendar', 'frontdesk']) {
    revalidatePath(`/app/${tenant}/${page}`);
  }
  return { ok: true, id: data ?? undefined };
}
