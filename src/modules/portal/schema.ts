import { z } from 'zod';
export const slugSchema = z.string().regex(/^[a-z0-9-]{2,63}$/);
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const passwordSchema = z.string().min(12).max(128);
const id = z.uuid();
const name = z.string().trim().min(2).max(120);
export const profileSchema = z.object({ name, phone: z.string().regex(/^\+92[1-9][0-9]{8,9}$/) });
const startsAt = z.iso.datetime({ offset: true });
export const portalPayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('book'), branchId: id, serviceId: id, staffId: id, startsAt }),
  z.object({ op: z.literal('cancel'), appointmentId: id, version: z.number().int().positive() }),
  z.object({
    op: z.literal('reschedule'),
    appointmentId: id,
    version: z.number().int().positive(),
    startsAt,
  }),
  z.object({ op: z.literal('profile'), name }),
]);
export const adminPayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('settings'), enabled: z.boolean() }),
  z.object({ op: z.literal('approve'), requestId: id, customerId: id, verified: z.literal(true) }),
  z.object({ op: z.literal('reject'), requestId: id }),
]);
