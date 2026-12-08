'use server';
import { revalidatePath } from 'next/cache';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { billingInput, changeInput } from './schema';
import { requireModule } from '@/modules/access/require-module';

export async function billingCommand(input: unknown) {
  requireModule('billing');
  const p = billingInput.safeParse(input);
  if (!p.success) return { ok: false, message: 'Check required fields, amount and confirmation.' };
  await requirePlatformAdmin('/platform/plans');
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('saas_admin_command', {
    p_request_id: p.data.key,
    p_payload: p.data.payload,
  });
  const messages: Record<string, string> = {
    stale_plan: 'Plan changed; refresh.',
    stale_subscription: 'Subscription changed; refresh.',
    usage_exceeds_plan: 'Current usage exceeds the selected plan.',
    usage_exceeds_plan_or_cancelled: 'Current usage exceeds this plan or subscription was cancelled.',
    verified_payment_required: 'Verified amount and receipt must match the open invoice.',
    wait_until_period_end: 'Current paid period has not ended.',
    already_managed_or_unavailable: 'Only unmanaged trial businesses can be enrolled.',
    plan_unavailable: 'Select an active plan.',
  };
  if (error)
    return {
      ok: false,
      message:
        messages[error.message] ?? 'Billing operation refused. Check state, access and duplicate references.',
    };
  revalidatePath('/platform/plans');
  return { ok: true, message: 'Saved.' };
}

export async function requestPlanChange(input: unknown) {
  requireModule('billing');
  const p = changeInput.safeParse(input);
  if (!p.success) return { ok: false, message: 'Choose a valid plan and billing cycle.' };
  const db = await createSupabaseServerClient();
  if (!(await db.auth.getUser()).data.user) return { ok: false, message: 'Sign in first.' };
  const { error } = await db.rpc('saas_request_change', {
    p_slug: p.data.slug,
    p_plan: p.data.plan,
    p_cycle: p.data.cycle,
    p_version: p.data.version,
  });
  if (error)
    return { ok: false, message: 'Request refused. Check your MFA, subscription version and open invoices.' };
  revalidatePath('/billing/' + p.data.slug);
  revalidatePath('/app/' + p.data.slug + '/subscription');
  return { ok: true, message: 'Change requested for the next billing period. No charge has been made.' };
}
