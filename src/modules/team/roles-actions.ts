'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { MEMBER_ROLE_MESSAGES, memberRolesSchema } from './roles-schema';

/** FEAT-005: replace a member's roles. Delegation, last admin and versions are enforced in the RPC. */
export async function changeMemberRoles(input: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = memberRolesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid request.' };
  const v = parsed.data;
  const path = `/app/${v.tenant}/staff`;
  const workspace = await requireWorkspace(v.tenant, path);
  if (!workspace.permissions.has('role.assign')) return { ok: false, error: 'Access denied.' };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('change_member_roles', {
    p_tenant_id: workspace.tenant.id,
    p_membership_id: v.membershipId,
    p_expected_version: v.expectedVersion,
    p_assignments: v.assignments.map((a) => ({ role_id: a.roleId, branch_id: a.branchId })),
  });
  if (error) return { ok: false, error: 'Role change is temporarily unavailable.' };
  if (data !== 'updated')
    return { ok: false, error: MEMBER_ROLE_MESSAGES[data] ?? MEMBER_ROLE_MESSAGES.forbidden };
  revalidatePath(path);
  return { ok: true };
}
