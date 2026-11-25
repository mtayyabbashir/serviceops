'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { getWorkspace } from '@/modules/tenancy/context';
import { recordAccessDenied } from './audit';
import { PERMISSIONS } from './permissions';
import { roleErrorMessage } from './role-errors';
import { normalizeRoleName } from './role-name';

/** Role writes per user per hour, counted BEFORE each attempt (refusals count too: review m2). */
const ROLE_WRITES_PER_HOUR = 60;
const DENIALS = new Set(['forbidden', 'permission_not_delegable', 'role_exceeds_your_access']);

async function guardAttempt(userId: string): Promise<string | null> {
  try {
    if (!(await consumeAttempt(`role:attempt:${userId}`, ROLE_WRITES_PER_HOUR, 3600)))
      return roleErrorMessage('rate_limited');
    return null;
  } catch {
    return 'Role changes are temporarily unavailable. Please try again shortly.';
  }
}

const slug = z.string().regex(/^[a-z0-9-]{2,63}$/);
const uuid = z.uuid();

const saveRoleSchema = z.object({
  tenant: slug,
  roleId: uuid.nullable(),
  version: z.number().int().positive().nullable(),
  name: z
    .string()
    .max(200)
    .transform((v, ctx) => {
      const name = normalizeRoleName(v);
      if (name === null) {
        ctx.addIssue({ code: 'custom', message: 'Role name contains characters that aren’t allowed.' });
        return z.NEVER;
      }
      return name;
    })
    .pipe(
      z.string().min(3, 'Role name must contain at least 3 characters.').max(60, 'Role name is too long.'),
    ),
  description: z.string().trim().max(300, 'Description is too long (300 characters at most).'),
  scope: z.enum(['branch', 'organization']),
  viewMode: z.enum(['full', 'mobile']),
  permissions: z.array(z.enum(PERMISSIONS)).min(1, 'Select at least one permission.').max(PERMISSIONS.length),
});

const statusSchema = z.object({
  tenant: slug,
  roleId: uuid,
  version: z.number().int().positive(),
  status: z.enum(['active', 'archived']),
});

export interface RoleActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Create or update a custom role. The database function is the authority (role.manage, delegation,
 * BR-RL-02, versioning, audit); this action validates input, verifies the session with the Auth
 * server (sensitive operation), and resolves the tenant from the caller's verified membership.
 */
export async function saveRole(input: unknown): Promise<RoleActionResult> {
  const parsed = saveRoleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const v = parsed.data;
  if (v.roleId && !v.version) return { ok: false, error: roleErrorMessage('role_version_conflict') };

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const limited = await guardAttempt(auth.user.id);
  if (limited) return { ok: false, error: limited };
  const workspace = await getWorkspace(v.tenant);
  if (!workspace) return { ok: false, error: roleErrorMessage('forbidden') };

  const { error } = await supabase.rpc('save_custom_role', {
    p_tenant_id: workspace.tenant.id,
    p_role_id: v.roleId as string,
    p_name: v.name,
    p_description: v.description,
    p_scope: v.scope,
    p_view_mode: v.viewMode,
    p_permissions: v.permissions,
    p_expected_version: v.version as number,
  });
  if (error) {
    if (DENIALS.has(error.message))
      await recordAccessDenied('access.role_change.denied', auth.user.id, workspace.tenant.id, {
        reason: error.message,
        role_id: v.roleId,
      });
    return { ok: false, error: roleErrorMessage(error.message, error.details) };
  }
  revalidatePath(`/app/${v.tenant}/permissions`);
  return { ok: true };
}

/** Archive (refused while assigned) or restore a custom role. */
export async function setRoleStatus(input: unknown): Promise<RoleActionResult> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Something went wrong. Reload the page and try again.' };
  const v = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const limited = await guardAttempt(auth.user.id);
  if (limited) return { ok: false, error: limited };
  const workspace = await getWorkspace(v.tenant);
  if (!workspace) return { ok: false, error: roleErrorMessage('forbidden') };

  const { error } = await supabase.rpc('set_custom_role_status', {
    p_role_id: v.roleId,
    p_status: v.status,
    p_expected_version: v.version,
  });
  if (error) {
    if (DENIALS.has(error.message))
      await recordAccessDenied('access.role_status.denied', auth.user.id, workspace.tenant.id, {
        reason: error.message,
        role_id: v.roleId,
        status: v.status,
      });
    return { ok: false, error: roleErrorMessage(error.message, error.details) };
  }
  revalidatePath(`/app/${v.tenant}/permissions`);
  return { ok: true };
}
