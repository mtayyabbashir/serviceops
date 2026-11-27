'use server';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { paymentInput, rupeesToPaisa } from './schema';
export type PaymentResult = { ok: true; balancePaisa: number } | { ok: false; error: string };
const ERRORS: Record<string, string> = {
  invalid_payment: 'Enter a valid payment amount and method.',
  forbidden: 'You do not have permission to record payments here.',
  payment_exceeds_balance: 'This amount exceeds the outstanding invoice balance.',
  idempotency_conflict: 'This payment request was already used. Refresh and try again.',
  booking_not_payable: 'Payments cannot be recorded against a cancelled or no-show appointment.',
  invoice_unavailable: 'The appointment invoice is unavailable.',
  rate_limited: 'Too many payment attempts. Please retry later.',
};
export async function recordAppointmentPayment(input: unknown): Promise<PaymentResult> {
  const parsed = paymentInput.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid payment information.' };
  const v = parsed.data;
  const amountPaisa = rupeesToPaisa(v.amount);
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 1)
    return { ok: false, error: 'Enter a positive payment amount.' };
  const workspace = await requireWorkspace(v.tenant, `/app/${v.tenant}/frontdesk`);
  if (!workspace.permissions.has('payment.record'))
    return { ok: false, error: 'Not authorized to record payments.' };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('record_appointment_payment', {
    p_appointment_id: v.appointmentId,
    p_amount_paisa: amountPaisa,
    p_method: v.method,
    p_idempotency_key: v.idempotencyKey,
    p_reference: v.reference,
  });
  if (error) return { ok: false, error: ERRORS[error.message] ?? 'Payment could not be recorded.' };
  revalidatePath(`/app/${v.tenant}/frontdesk`);
  revalidatePath(`/app/${v.tenant}/appointments`);
  return { ok: true, balancePaisa: Number((data as { balance_paisa: number }).balance_paisa) };
}
