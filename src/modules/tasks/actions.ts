'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { taskInput } from './schema';

export async function taskCommand(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = taskInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check the required task fields.' };
  const { tenant, key, payload } = parsed.data;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/tasks`);
  if (!workspace.permissions.has('task.manage') && !workspace.permissions.has('task.view_own')) {
    return { ok: false, error: 'Access denied.' };
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('task_command', {
    p_tenant_id: workspace.tenant.id,
    p_request_id: key,
    p_payload: payload,
  });
  if (error) {
    const messages: Record<string, string> = {
      forbidden: 'You do not have permission.',
      self_approval_forbidden: 'A different manager must approve this task.',
      invalid_assignee: 'Select an active member assigned to the branch.',
      invalid_due: 'Choose a valid due date.',
      stale_task: 'The task changed. Refresh before retrying.',
      reason_required: 'Enter a reason.',
      invalid_task_transition: 'This action is not available for the current task status.',
    };
    return { ok: false, error: messages[error.message] ?? 'Unable to save the task.' };
  }
  revalidatePath(`/app/${tenant}/tasks`);
  return { ok: true };
}
