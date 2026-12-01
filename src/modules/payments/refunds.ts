'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';

const input = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  paymentId: z.uuid(),
  amountPaisa: z.number().int().positive().max(1000000000),
  reason: z.string().trim().min(3).max(250),
  key: z.uuid(),
});

export async function refundPayment(value: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = input.safeParse(value);
  if (!parsed.success) return { ok: false, error: 'Check the amount and reason.' };
  const v = parsed.data;
  const workspace = await requireWorkspace(v.tenant, `/app/${v.tenant}/payments`);
  if (!workspace.permissions.has('payment.refund')) return { ok: false, error: 'Access denied.' };
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('record_payment_refund', {
    p_tenant_id: workspace.tenant.id,
    p_payment_id: v.paymentId,
    p_amount_paisa: v.amountPaisa,
    p_reason: v.reason,
    p_idempotency_key: v.key,
  });
  if (error) return { ok: false, error: 'Refund refused. Check permissions, MFA and remaining balance.' };
  revalidatePath(`/app/${v.tenant}/payments`);
  revalidatePath(`/app/${v.tenant}/frontdesk`);
  return { ok: true };
}
