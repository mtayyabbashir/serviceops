'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { deliverOutboxAfterResponse } from '@/modules/email/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { configureInvitations } from '@/modules/invitations/server';
import { platformErrorMessage } from './errors';
import { provisionSchema, resendOwnerSchema, rupeesToPaisa, splitOwnerName } from './onboarding';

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

export interface ProvisionResult extends PlatformActionResult {
  tenantName?: string;
  ownerEmail?: string;
  /** Which wizard step holds the field the database refused (so the dialog can go back to it). */
  step?: 0 | 1 | 2;
}

const STEP_OF_ERROR: Record<string, 0 | 1 | 2> = {
  invalid_name: 0,
  business_name_reserved: 0,
  business_name_taken: 0,
  invalid_industry: 0,
  invalid_phone: 0,
  invalid_email: 0,
  invalid_owner_name: 0,
  owner_is_platform_admin: 0,
  invalid_plan: 1,
  invalid_branch_name: 1,
  invalid_city: 1,
  invalid_address: 1,
  invalid_hours: 1,
  invalid_service_name: 2,
  invalid_duration: 2,
  invalid_price: 2,
  invalid_resource_type: 2,
};

/**
 * "Onboard new business" (FEAT-008b). `provision_tenant` is the authority: aal2 platform grant, validation,
 * uniqueness, one transaction for business + branch + starter catalogue + owner invitation, audit and
 * rate limit. The request id makes a double submit return the first result. The invitation email is
 * delivered after the response through the outbox.
 */
export async function provisionTenant(input: unknown): Promise<ProvisionResult> {
  const parsed = provisionSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const section = issue?.path[0];
    const step =
      section === 'identity' ? 0 : section === 'operations' ? 1 : section === 'starter' ? 2 : undefined;
    return { ok: false, error: issue?.message ?? 'Check the form.', step };
  }
  const { requestId, identity, operations, starter } = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  try {
    if (!(await consumeAttempt(`platform:attempt:${auth.user.id}`, WRITES_PER_HOUR, 3600)))
      return { ok: false, error: platformErrorMessage('rate_limited'), code: 'rate_limited' };
    await configureInvitations();
  } catch {
    return { ok: false, error: 'Onboarding is temporarily unavailable. Please try again shortly.' };
  }
  const owner = splitOwnerName(identity.owner);
  const service = starter.createService ? starter : null;
  const { data, error } = await supabase.rpc('provision_tenant', {
    p_request_id: requestId,
    p_name: identity.name,
    p_industry: identity.industry,
    p_contact_phone: identity.phone as string,
    p_owner_email: identity.email,
    p_owner_first_name: owner.first,
    p_owner_last_name: owner.last as string,
    p_plan: operations.plan,
    p_branch_name: operations.branch,
    p_city: operations.city,
    p_address: operations.address as string,
    p_opens_at: operations.open,
    p_closes_at: operations.close,
    p_service_name: (service?.serviceName ?? null) as string,
    p_service_minutes: (service?.serviceDuration ?? null) as number,
    p_service_price_paisa: (service ? rupeesToPaisa(service.servicePrice) : null) as number,
    p_resource_type: (starter.resourceType || null) as string,
  });
  if (error) {
    if (error.message === 'forbidden')
      await recordAccessDenied('access.platform_tenant.denied', auth.user.id, null, {
        reason: error.message,
        operation: 'provision',
      });
    return {
      ok: false,
      error: platformErrorMessage(error.message),
      code: error.message,
      step: STEP_OF_ERROR[error.message],
    };
  }
  const row = data?.[0];
  if (!row || !['provisioned', 'already_provisioned'].includes(row.result))
    return { ok: false, error: platformErrorMessage('unexpected') };
  if (row.result === 'provisioned') deliverOutboxAfterResponse();
  revalidatePath('/platform', 'layout');
  return { ok: true, tenantName: identity.name, ownerEmail: identity.email };
}

/** Resend (or re-issue after expiry) the owner invitation of a business without an owner (FEAT-008b). */
export async function resendOwnerInvitation(input: unknown): Promise<PlatformActionResult> {
  const parsed = resendOwnerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: platformErrorMessage('invalid_input') };
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  try {
    if (!(await consumeAttempt(`platform:attempt:${auth.user.id}`, WRITES_PER_HOUR, 3600)))
      return { ok: false, error: platformErrorMessage('rate_limited'), code: 'rate_limited' };
    await configureInvitations();
  } catch {
    return { ok: false, error: 'Invitations are temporarily unavailable. Please try again shortly.' };
  }
  const { data, error } = await supabase.rpc('platform_resend_owner_invitation', {
    p_tenant_id: parsed.data.tenantId,
  });
  const result = error ? 'unexpected' : (data ?? 'unexpected');
  if (result !== 'resent') {
    if (result === 'forbidden')
      await recordAccessDenied('access.platform_tenant.denied', auth.user.id, null, {
        reason: result,
        tenant_id: parsed.data.tenantId,
        operation: 'resend_owner_invitation',
      });
    return { ok: false, error: platformErrorMessage(result), code: result };
  }
  deliverOutboxAfterResponse();
  revalidatePath('/platform', 'layout');
  return { ok: true };
}
