import { z } from 'zod';

export const bookingInput = z.object({
  tenant: z.string().min(2).max(100),
  branchId: z.string().uuid(),
  customerId: z.string().uuid(),
  serviceId: z.string().uuid(),
  staffId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
  source: z.enum(['reception', 'walk_in', 'online', 'mobile']).default('reception'),
  notes: z.string().max(500).default(''),
});
export const statusInput = z.object({
  tenant: z.string().min(2).max(100),
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(['checked_in', 'in_service', 'completed', 'cancelled', 'no_show']),
});
export type BookingInput = z.infer<typeof bookingInput>;
