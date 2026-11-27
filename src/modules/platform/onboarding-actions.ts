'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { deliverOutboxAfterResponse } from '@/modules/email/server';
import { consumeAttempt } from '@/modules/identity/security-events';
import { configureInvitations } from '@/modules/invitations/server';
import { requirePlatformAdmin } from './context';
import { onboardingInput } from './onboarding-schema';

export type OnboardingResult =
  | { ok: true; tenantId: string; slug: string; invitationUrl: string }
  | { ok: false; error: string };

const MESSAGES: Record<string, string> = {
  forbidden: 'A verified Platform Administrator account is required.',
  rate_limited: 'Too many attempts. Try again later.',
  invalid_input: 'Check the business, branch and owner information.',
  business_exists: 'A business with this name or URL identifier already exists.',
  owner_role_missing: 'The Business Administrator role is not configured.',
  invitation_not_configured: 'Invitation delivery is not configured. Contact the system administrator.',
};

export async function onboardBusiness(input: unknown): Promise<OnboardingResult> {
  const parsed = onboardingInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the business details.' };
  }
  // requirePlatformAdmin checks Supabase Auth, an active platform grant and AAL2.
  const admin = await requirePlatformAdmin('/platform/tenants');
  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user || auth.user.id !== admin.id) return { ok: false, error: 'Sign in again.' };
  try {
    if (!(await consumeAttempt(`platform:onboard:attempt:${admin.id}`, 20, 3600))) {
      return { ok: false, error: MESSAGES.rate_limited ?? 'Too many attempts. Please try later.' };
    }
    // Sets a trusted origin for queued messages; never let a browser choose the invitation host.
    await configureInvitations();
  } catch {
    return { ok: false, error: 'Onboarding is temporarily unavailable. Try again later.' };
  }
  const v = parsed.data;
  const { data, error } = await supabase.rpc('platform_onboard_business', {
    p_name: v.name,
    p_slug: v.slug,
    p_industry: v.industry,
    p_plan: v.plan,
    p_branch_name: v.branchName,
    p_branch_city: v.branchCity,
    p_branch_address: v.branchAddress,
    p_owner_email: v.ownerEmail,
    p_owner_first: v.ownerFirst,
    p_owner_last: v.ownerLast,
  });
  if (error)
    return {
      ok: false,
      error: MESSAGES[error.message] ?? 'Business onboarding failed. Check the details and retry.',
    };
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    typeof data.tenantId !== 'string' ||
    typeof data.slug !== 'string' ||
    typeof data.invitationUrl !== 'string'
  ) {
    return {
      ok: false,
      error: 'Business created but its invitation could not be displayed. Refresh the directory.',
    };
  }
  deliverOutboxAfterResponse();
  revalidatePath('/platform');
  revalidatePath('/platform/tenants');
  return { ok: true, tenantId: data.tenantId, slug: data.slug, invitationUrl: data.invitationUrl };
}
