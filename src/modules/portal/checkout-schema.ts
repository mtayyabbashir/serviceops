import { z } from 'zod';

const id = z.uuid();
export const checkoutInput = z.object({
  kind: z.enum(['invoice', 'package']),
  targetId: id,
  branchId: id,
  version: z.number().int().positive(),
  amountPaisa: z.number().int().min(1).max(1_000_000_000),
  method: z.enum(['bank_transfer', 'jazzcash', 'easypaisa', 'card', 'cash', 'other']),
  reference: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v)),
});
export const checkoutCatalog = z.object({
  plans: z.array(
    z.object({
      id,
      name: z.string(),
      kind: z.string(),
      sessions: z.number(),
      validity_days: z.number(),
      price_paisa: z.number(),
      version: z.number(),
    }),
  ),
  requests: z.array(
    z.object({
      id,
      kind: z.string(),
      target_id: id,
      branch_id: id,
      amount_paisa: z.number(),
      method: z.string(),
      customer_reference: z.string(),
      status: z.string(),
      created_at: z.string(),
    }),
  ),
});
export type CheckoutInput = z.infer<typeof checkoutInput>;
