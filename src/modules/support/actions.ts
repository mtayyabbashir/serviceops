'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { commandInput } from './schema';
import { requireModule } from '@/modules/access/require-module';

export async function changeSupport(input: unknown): Promise<{ ok: boolean; message: string }> {
  requireModule('support');
  const p = commandInput.safeParse(input);
  if (!p.success) return { ok: false, message: 'Check the required fields and permitted values.' };
  const db = await createSupabaseServerClient();
  if (!(await db.auth.getUser()).data.user) return { ok: false, message: 'Sign in first.' };
  const { error } = await db.rpc('support_command', { p_request_id: p.data.key, p_payload: p.data.payload });
  const messages: Record<string, string> = {
    stale_ticket: 'Ticket changed. Refresh before retrying.',
    stale_sla: 'SLA changed. Refresh.',
    stale_article: 'Article changed. Refresh.',
    reopen_first: 'Reopen this ticket before replying.',
    reply_before_resolution: 'Send a public response before resolving.',
    reopen_unavailable: 'Reopening is available for unrated tickets within seven days of resolution.',
    rating_unavailable: 'Only the original requester can rate an unrated resolved ticket.',
    agent_needs_mfa: 'Agent needs an existing account with verified MFA.',
    ticket_limit: 'Too many open tickets.',
    invalid_transition: 'This status transition is not allowed.',
  };
  if (error)
    return {
      ok: false,
      message: messages[error.message] ?? 'Operation refused. Check access, status and current version.',
    };
  revalidatePath('/platform/support');
  revalidatePath('/support-desk');
  revalidatePath('/helpdesk/[slug]', 'page');
  revalidatePath('/app/[tenant]/support', 'page');
  return { ok: true, message: 'Saved.' };
}
