'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { deliverOutboxAfterResponse } from '@/modules/email/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { getWorkspace } from '@/modules/tenancy/context';
import { invitationErrorMessage } from './errors';
import { invitationIdSchema, inviteSchema } from './schema';
import { configureInvitations } from './server';

/**
 * Team page invitation actions (FEAT-006). The database functions are the authority (user.invite,
 * delegation, duplicates, rate limits, token, audit of refusals, outbox); these actions validate input, verify the
 * session with the Auth server (sensitive operation), resolve the tenant from the caller's verified
 * membership, and trigger delivery after the response.
 */

/** Invitation changes per user per hour, counted BEFORE each attempt (refusals count too). */
const ATTEMPTS_PER_HOUR = 60;

export interface InvitationActionResult {
  ok: boolean;
  error?: string;
  fieldErrors?: Partial<
    Record<'email' | 'firstName' | 'lastName' | 'roleId' | 'branchId' | 'message', string>
  >;
}

async function begin(tenant: string) {
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: 'Your session has expired. Please sign in again.' } as const;
  try {
    if (!(await consumeAttempt(`invite:attempt:${auth.user.id}`, ATTEMPTS_PER_HOUR, 3600)))
      return { error: invitationErrorMessage('rate_limited') } as const;
  } catch {
    return { error: 'Invitations are temporarily unavailable. Please try again shortly.' } as const;
  }
  const workspace = await getWorkspace(tenant);
  if (!workspace) return { error: invitationErrorMessage('forbidden') } as const;
  try {
    await configureInvitations();
  } catch {
    return { error: 'Invitations are temporarily unavailable. Please try again shortly.' } as const;
  }
  return { supabase, userId: auth.user.id, tenantId: workspace.tenant.id } as const;
}

export async function inviteMember(input: unknown): Promise<InvitationActionResult> {
  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: InvitationActionResult['fieldErrors'] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && key !== 'tenant' && !(key in fieldErrors))
        (fieldErrors as Record<string, string>)[key] = issue.message;
    }
    return { ok: false, error: 'Check the highlighted fields.', fieldErrors };
  }
  const v = parsed.data;
  const ctx = await begin(v.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };

  const { data, error } = await ctx.supabase.rpc('create_invitation', {
    p_tenant_id: ctx.tenantId,
    p_email: v.email,
    p_first_name: v.firstName,
    p_last_name: v.lastName,
    p_role_id: v.roleId,
    p_branch_id: v.branchId as string,
    p_message: v.message,
  });
  // Refusals come back as result keys; the database has already audited and rate-counted them (MN-1).
  const result = error ? 'unexpected' : (data?.[0]?.result ?? 'unexpected');
  if (result !== 'created') return { ok: false, error: invitationErrorMessage(result) };
  deliverOutboxAfterResponse();
  revalidatePath(`/app/${v.tenant}/staff`);
  return { ok: true };
}

export async function resendInvitation(input: unknown): Promise<InvitationActionResult> {
  const parsed = invitationIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: invitationErrorMessage('invalid_input') };
  const ctx = await begin(parsed.data.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { data, error } = await ctx.supabase.rpc('resend_invitation', {
    p_invitation_id: parsed.data.invitationId,
  });
  const result = error ? 'unexpected' : (data ?? 'unexpected');
  if (result !== 'resent') return { ok: false, error: invitationErrorMessage(result) };
  deliverOutboxAfterResponse();
  revalidatePath(`/app/${parsed.data.tenant}/staff`);
  return { ok: true };
}

export async function revokeInvitation(input: unknown): Promise<InvitationActionResult> {
  const parsed = invitationIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: invitationErrorMessage('invalid_input') };
  const ctx = await begin(parsed.data.tenant);
  if ('error' in ctx) return { ok: false, error: ctx.error };
  const { data, error } = await ctx.supabase.rpc('revoke_invitation', {
    p_invitation_id: parsed.data.invitationId,
  });
  const result = error ? 'unexpected' : (data ?? 'unexpected');
  if (result !== 'revoked') return { ok: false, error: invitationErrorMessage(result) };
  revalidatePath(`/app/${parsed.data.tenant}/staff`);
  return { ok: true };
}
