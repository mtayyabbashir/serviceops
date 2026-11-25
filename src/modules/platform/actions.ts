'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { platformErrorMessage } from './errors';

const schema = z.object({
  tenantId: z.uuid(),
  plan: z.enum(['starter', 'growth', 'enterprise']),
  status: z.enum(['trial', 'active', 'suspended', 'closed']),
  reason: z.string().trim().max(500, 'The reason is too long (500 characters at most).'),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});

export interface PlatformActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Change a business's plan or status (FR-008-06). The database function is the authority (aal2 platform
 * grant, transitions, reason, versioning, audit); this action validates input and verifies the session
 * with the Auth server, as for every sensitive operation.
 */
export async function updateTenant(input: unknown): Promise<PlatformActionResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const v = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const { error } = await supabase.rpc('platform_update_tenant', {
    p_tenant_id: v.tenantId,
    p_plan: v.plan,
    p_status: v.status,
    p_reason: v.reason,
    p_expected_updated_at: v.expectedUpdatedAt,
  });
  if (error) return { ok: false, error: platformErrorMessage(error.message) };
  revalidatePath('/platform', 'layout');
  return { ok: true };
}
