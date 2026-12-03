import { z } from 'zod';

const id = z.uuid();
const version = z.number().int().positive();
const plan = {
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['package', 'membership']),
  serviceIds: z.array(id).min(1).max(50),
  sessions: z.number().int().min(1).max(10000),
  days: z.number().int().min(1).max(3660),
  pricePaisa: z.number().int().min(0).max(1000000000),
};
const sale = {
  branchId: id,
  customerId: id,
  planId: id,
  version,
  method: z.enum(['cash', 'bank_transfer', 'card', 'jazzcash', 'easypaisa', 'other']),
  reference: z.string().trim().max(120),
  confirmed: z.literal(true),
};

export const packagePayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), ...plan }),
  z.object({ op: z.literal('edit'), planId: id, version, ...plan }),
  z.object({ op: z.literal('archive'), planId: id, version }),
  z.object({ op: z.literal('sell'), ...sale }),
  z.object({ op: z.literal('renew'), purchaseId: id, ...sale }),
  z.object({ op: z.literal('reserve'), purchaseId: id, appointmentId: id }),
  z.object({ op: z.literal('suspend'), purchaseId: id }),
  z.object({ op: z.literal('resume'), purchaseId: id }),
  z.object({ op: z.literal('cancel'), purchaseId: id }),
  z.object({
    op: z.literal('refund'),
    purchaseId: id,
    reason: z.string().trim().min(3).max(250),
    confirmed: z.literal(true),
  }),
]);

export const packageInput = z.object({
  tenant: z.string().min(2).max(100),
  key: id,
  payload: packagePayload,
});
