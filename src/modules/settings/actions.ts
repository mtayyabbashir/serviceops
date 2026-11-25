'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { consumeAttempt } from '@/modules/identity/security-events';
import { getWorkspace } from '@/modules/tenancy/context';
import { DENIAL_KEYS, settingsErrorMessage } from './errors';
import { branchSchema, businessProfileSchema, tenantSettingsSchema } from './schema';

/** Settings/branch write attempts per person per hour, counted BEFORE each attempt (refusals count too). */
const WRITES_PER_HOUR = 60;

export interface SettingsActionResult {
  ok: boolean;
  error?: string;
  /** Field name → message, for inline errors. */
  fieldErrors?: Record<string, string>;
}

const slug = z.string().regex(/^[a-z0-9-]{2,63}$/);

const saveSettingsSchema = z.object({
  tenant: slug,
  version: z.number().int().positive(),
  profile: businessProfileSchema,
  settings: tenantSettingsSchema,
});

const saveBranchSchema = z.object({
  tenant: slug,
  branchId: z.uuid().nullable(),
  version: z.number().int().positive().nullable(),
  branch: branchSchema,
});

function issuesToResult(error: z.ZodError): SettingsActionResult {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.filter((p) => typeof p === 'string').join('.');
    if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return { ok: false, error: error.issues[0]?.message ?? 'Check the form.', fieldErrors };
}

async function guardAttempt(userId: string): Promise<string | null> {
  try {
    if (!(await consumeAttempt(`settings:attempt:${userId}`, WRITES_PER_HOUR, 3600)))
      return settingsErrorMessage('rate_limited');
    return null;
  } catch {
    return 'Changes are temporarily unavailable. Please try again shortly.';
  }
}

/**
 * Saves the business profile and booking policies. The database function is the authority
 * (settings.manage held business-wide, D-07, validation of every key, versioning, audit); this action
 * validates input, verifies the session with the Auth server and resolves the tenant from the caller's
 * verified membership.
 */
export async function saveBusinessSettings(input: unknown): Promise<SettingsActionResult> {
  const parsed = saveSettingsSchema.safeParse(input);
  if (!parsed.success) return issuesToResult(parsed.error);
  const v = parsed.data;

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const limited = await guardAttempt(auth.user.id);
  if (limited) return { ok: false, error: limited };
  const workspace = await getWorkspace(v.tenant);
  if (!workspace) return { ok: false, error: settingsErrorMessage('forbidden') };

  const { error } = await supabase.rpc('update_business_settings', {
    p_tenant_id: workspace.tenant.id,
    p_name: v.profile.name,
    p_contact_phone: v.profile.contactPhone as string,
    p_contact_email: v.profile.contactEmail as string,
    p_address: v.profile.address as string,
    p_settings: v.settings,
    p_expected_version: v.version,
  });
  if (error) {
    if (DENIAL_KEYS.has(error.message))
      await recordAccessDenied('access.settings_change.denied', auth.user.id, workspace.tenant.id, {
        reason: error.message,
      });
    return { ok: false, error: settingsErrorMessage(error.message) };
  }
  revalidatePath(`/app/${v.tenant}`, 'layout');
  return { ok: true };
}

/** Creates a branch (branchId null) or edits one, including suspending/reactivating it. */
export async function saveBranch(input: unknown): Promise<SettingsActionResult> {
  const parsed = saveBranchSchema.safeParse(input);
  if (!parsed.success) return issuesToResult(parsed.error);
  const v = parsed.data;
  if (v.branchId && !v.version) return { ok: false, error: settingsErrorMessage('version_conflict') };

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const limited = await guardAttempt(auth.user.id);
  if (limited) return { ok: false, error: limited };
  const workspace = await getWorkspace(v.tenant);
  if (!workspace) return { ok: false, error: settingsErrorMessage('forbidden') };

  const { error } = await supabase.rpc('save_branch', {
    p_tenant_id: workspace.tenant.id,
    p_branch_id: v.branchId as string,
    p_name: v.branch.name,
    p_city: v.branch.city,
    p_address: v.branch.address as string,
    p_phone: v.branch.phone as string,
    p_opens_at: v.branch.opensAt,
    p_closes_at: v.branch.closesAt,
    p_status: v.branch.status,
    p_expected_version: v.version as number,
  });
  if (error) {
    if (DENIAL_KEYS.has(error.message))
      await recordAccessDenied('access.branch_change.denied', auth.user.id, workspace.tenant.id, {
        reason: error.message,
        branch_id: v.branchId,
      });
    return { ok: false, error: settingsErrorMessage(error.message) };
  }
  revalidatePath(`/app/${v.tenant}/branches`);
  return { ok: true };
}
