'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { consumeAttempt } from '@/modules/identity/security-events';
import { platformErrorMessage } from './errors';

/** Console writes per admin per hour, counted BEFORE each attempt (refusals count too: review m3). */
const WRITES_PER_HOUR = 60;

const schema = z.object({
  tenantId: z.uuid(),
  plan: z.enum(['starter', 'growth', 'enterprise']),
  status: z.enum(['trial', 'active', 'suspended', 'closed']),
  // Line breaks are collapsed to spaces, as in the database (review m1).
  reason: z
    .string()
    .max(2000)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(500, 'The reason is too long (500 characters at most).')),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});

export interface PlatformActionResult {
  ok: boolean;
  error?: string;
  /** Stable error key, e.g. `tenant_version_conflict` (the dialog then reloads). */
  code?: string;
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
  try {
    if (!(await consumeAttempt(`platform:attempt:${auth.user.id}`, WRITES_PER_HOUR, 3600)))
      return { ok: false, error: platformErrorMessage('rate_limited'), code: 'rate_limited' };
  } catch {
    return { ok: false, error: 'Changes are temporarily unavailable. Please try again shortly.' };
  }
  const { error } = await supabase.rpc('platform_update_tenant', {
    p_tenant_id: v.tenantId,
    p_plan: v.plan,
    p_status: v.status,
    p_reason: v.reason,
    p_expected_updated_at: v.expectedUpdatedAt,
  });
  if (error) {
    if (error.message === 'forbidden')
      // Platform-level event: the tenant id comes from the request, so it is metadata only.
      await recordAccessDenied('access.platform_tenant.denied', auth.user.id, null, {
        reason: error.message,
        tenant_id: v.tenantId,
        status: v.status,
      });
    return { ok: false, error: platformErrorMessage(error.message), code: error.message };
  }
  revalidatePath('/platform', 'layout');
  return { ok: true };
}
