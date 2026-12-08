'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { checkoutInput } from './checkout-schema';
import { slugSchema } from './schema';
import { requireModule } from '@/modules/access/require-module';

type Result = { ok?: boolean; message: string };

export async function submitCheckout(slug: string, key: string, input: unknown): Promise<Result> {
  requireModule('portal');
  const parsed = checkoutInput.safeParse(input);
  if (!slugSchema.safeParse(slug).success || !z.uuid().safeParse(key).success || !parsed.success)
    return { message: 'Check the payment method and reference.' };
  const db = await createSupabaseServerClient();
  if (!(await db.auth.getUser()).data.user) return { message: 'Sign in first.' };
  const { error } = await db.rpc('portal_checkout_submit', {
    p_slug: slug,
    p_request_id: key,
    p_payload: parsed.data,
  });
  if (error) return { message: 'Unable to submit. Check the current quote or an existing pending request.' };
  revalidatePath('/portal/' + slug);
  return { ok: true, message: 'Submitted for reconciliation. This is not a payment confirmation.' };
}

export async function cancelCheckout(slug: string, id: string): Promise<Result> {
  requireModule('portal');
  if (!slugSchema.safeParse(slug).success || !z.uuid().safeParse(id).success)
    return { message: 'Invalid request.' };
  const db = await createSupabaseServerClient();
  if (!(await db.auth.getUser()).data.user) return { message: 'Sign in first.' };
  const { data, error } = await db.rpc('portal_checkout_cancel', { p_slug: slug, p_id: id });
  if (error || !data) return { message: 'Request is no longer pending.' };
  revalidatePath('/portal/' + slug);
  return { ok: true, message: 'Request cancelled.' };
}

export async function reviewCheckout(slug: string, _state: Result | object, form: FormData): Promise<Result> {
  requireModule('portal');
  const parsed = z
    .discriminatedUnion('op', [
      z.object({ op: z.literal('reject'), id: z.uuid() }),
      z.object({
        op: z.literal('fulfill'),
        id: z.uuid(),
        verifiedReference: z.string().trim().min(3).max(120),
        confirmed: z.literal(true),
      }),
    ])
    .safeParse({
      op: form.get('op'),
      id: form.get('id'),
      verifiedReference: form.get('verifiedReference'),
      confirmed: form.has('confirmed'),
    });
  if (!parsed.success || !slugSchema.safeParse(slug).success)
    return { message: 'Independent receipt verification is required.' };
  const w = await requireWorkspace(slug, '/app/' + slug + '/portal/checkout');
  const db = await createSupabaseServerClient();
  const { id, ...payload } = parsed.data;
  const { error } = await db.rpc('portal_checkout_review', {
    p_tenant_id: w.tenant.id,
    p_id: id,
    p_payload: payload,
  });
  if (error)
    return {
      message: 'Review refused. Check MFA, branch permissions, receipt uniqueness and the current amount.',
    };
  revalidatePath('/app/' + slug + '/portal/checkout');
  return { ok: true, message: 'Review saved.' };
}
