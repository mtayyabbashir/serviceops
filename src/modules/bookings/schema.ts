import { z } from 'zod';

export const bookingInput = z.object({
  tenant: z.string().min(2).max(100),
  branchId: z.string().uuid(),
  customerId: z.string().uuid(),
  serviceId: z.string().uuid(),
  staffId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
  // Staff bookings never use the online channel (the customer portal does).
  source: z.enum(['reception', 'walk_in', 'mobile']).default('reception'),
  notes: z.string().max(500).default(''),
});
export const statusInput = z.object({
  tenant: z.string().min(2).max(100),
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(['confirmed', 'checked_in', 'in_service', 'completed', 'cancelled', 'no_show']),
});
export const rescheduleInput = z.object({
  tenant: z.string().min(2).max(100),
  id: z.string().uuid(),
  version: z.number().int().positive(),
  staffId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
});
/** A calendar day (YYYY-MM-DD) for the booking lists; anything else falls back to today. */
export const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** The `?day=` search parameter, when it is a single value. */
export function dayOf(params: { day?: string | string[] }): string | undefined {
  return typeof params.day === 'string' ? params.day : undefined;
}
/** Free start times of a service at a branch on one local day (optionally one provider). */
export const availabilityInput = z.object({
  tenant: z.string().min(2).max(100),
  branchId: z.string().uuid(),
  serviceId: z.string().uuid(),
  day: dayParam,
  staffId: z.string().uuid().optional(),
});
export type AvailabilitySlot = { staffId: string; startsAt: string };
export type BookingInput = z.infer<typeof bookingInput>;
