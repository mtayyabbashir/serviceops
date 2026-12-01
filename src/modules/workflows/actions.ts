'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { workflowInput } from './schema';

export async function changeWorkflow(input: unknown): Promise<{ ok: boolean; message: string }> {
  const p = workflowInput.safeParse(input);
  if (!p.success) return { ok: false, message: 'Check rule fields, conditions and approval reason.' };
  const { tenant, key, payload } = p.data;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/workflows');
  if (!w.permissions.has('workflow.manage')) return { ok: false, message: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('workflow_command', {
    p_tenant_id: w.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  const messages: Record<string, string> = {
    forbidden: 'Organization-level workflow permission and MFA are required.',
    independent_approval_required: 'An independent manager must approve or reject this run.',
    invalid_task_assignee: 'Choose an eligible task assignee in the selected branch.',
    invalid_source_recipient: 'The recipient needs permission to access the source module.',
    invalid_alert_assignee: 'Alert recipients must be workflow managers.',
    source_access_denied: 'The rule owner needs organization-level access to the source module.',
    stale_rule: 'The rule has changed. Refresh the page.',
    rule_limit: 'A maximum of 20 unarchived rules is allowed.',
  };
  if (error) return { ok: false, message: messages[error.message] ?? 'Workflow change refused.' };
  revalidatePath('/app/' + tenant + '/workflows');
  return { ok: true, message: 'Saved.' };
}

export async function processWorkflows(tenant: string): Promise<{ ok: boolean; message: string }> {
  if (
    !z
      .string()
      .regex(/^[a-z0-9-]{2,63}$/)
      .safeParse(tenant).success
  )
    return { ok: false, message: 'Invalid workspace.' };
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/workflows');
  if (!w.permissions.has('workflow.manage')) return { ok: false, message: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc('workflow_process_tenant', { p_tenant_id: w.tenant.id });
  if (error) return { ok: false, message: 'Unable to process due workflows. Check MFA and access.' };
  revalidatePath('/app/' + tenant + '/workflows');
  return { ok: true, message: 'Processed ' + String(data ?? 0) + ' due runs. Check execution history.' };
}
