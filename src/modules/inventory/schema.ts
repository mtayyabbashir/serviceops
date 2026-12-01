import { z } from 'zod';

const id = z.uuid();
const quantity = z.number().int().min(1).max(1000000);
const text = (max: number) => z.string().trim().min(1).max(max);
export const inventoryPayload = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('item'),
    sku: text(60),
    name: text(120),
    unit: text(30),
    reorder: z.number().int().min(0).max(1000000),
  }),
  z.object({ op: z.literal('supplier'), name: text(120), contact: z.string().trim().max(250) }),
  z.object({
    op: z.literal('order'),
    itemId: id,
    supplierId: id,
    qty: quantity,
    costPaisa: z.number().int().min(0).max(1000000000),
  }),
  z.object({ op: z.literal('submit'), orderId: id }),
  z.object({ op: z.literal('cancel'), orderId: id }),
  z.object({ op: z.literal('receive'), orderId: id, qty: quantity }),
  z
    .object({
      op: z.literal('adjust'),
      itemId: id,
      delta: z
        .number()
        .int()
        .min(-1000000)
        .max(1000000)
        .refine((n) => n !== 0),
      kind: z.enum(['adjustment', 'consumption']),
      reason: z.string().trim().min(3).max(250),
    })
    .refine((v) => v.kind !== 'consumption' || v.delta < 0),
]);
export const inventoryInput = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  branchId: id,
  key: id,
  payload: inventoryPayload,
});
