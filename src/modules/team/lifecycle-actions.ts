'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { requireWorkspace } from '@/modules/tenancy/context';
import { membershipLifecycleSchema } from './lifecycle-schema';

export async function changeMemberStatus(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = membershipLifecycleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Choose a valid status and enter a reason.' };
  const v = parsed.data;
  const path = `/app/${v.tenant}/staff`;
  const workspace = await requireWorkspace(v.tenant, path);
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user || auth.user.id !== workspace.user.id) return { ok: false, error: 'Please sign in again.' };
  const permission = v.status === 'suspended' ? 'user.suspend' : 'user.manage';
  if (!workspace.permissions.has(permission)) return { ok: false, error: 'Access denied.' };
  try {
    if (!(await consumeAttempt(`member:attempt:${auth.user.id}`, 60, 3600)))
      return { ok: false, error: 'Too many changes. Try again later.' };
  } catch {
    return { ok: false, error: 'Member management is temporarily unavailable.' };
  }
  const { data, error } = await supabase.rpc('change_member_status', {
    p_tenant_id: workspace.tenant.id,
    p_membership_id: v.membershipId,
    p_expected_version: v.expectedVersion,
    p_status: v.status,
    p_reason: v.reason,
  });
  if (error)
    return {
      ok: false,
      error: 'Change denied or unavailable. Verify your access and two-step verification.',
    };
  if (data === 'rate_limited')
    return { ok: false, error: 'Too many status changes in the last hour. Try again later.' };
  if (data === 'last_admin')
    return { ok: false, error: 'The business must keep at least one active Business Admin.' };
  if (data !== 'updated')
    return {
      ok: false,
      error: 'Membership has changed or the transition is invalid. Refresh and try again.',
    };
  revalidatePath(path);
  return { ok: true };
}
