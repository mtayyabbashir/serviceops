import { z } from 'zod';
import { nameField, phoneField, emailField } from '@/modules/customers/schema';
export const slugSchema = z.string().regex(/^[a-z0-9-]{2,63}$/);
export const importRows = z
  .array(z.object({ name: nameField, phone: phoneField, email: emailField }))
  .min(1)
  .max(50);
export const previewSchema = z.array(
  z.object({
    row: z.number().int(),
    status: z.enum(['ready', 'invalid_fields', 'duplicate_in_file', 'phone_exists']),
  }),
);
export const retentionSchema = z.object({
  configured: z.boolean(),
  candidates: z.number().int().nonnegative(),
});
export const metricsSchema = z.object({
  businesses: z.number(),
  active_businesses: z.number(),
  trial_businesses: z.number(),
  new_businesses: z.number(),
  active_branches: z.number(),
  active_members: z.number(),
  bookings: z.number(),
  booking_active_businesses: z.number(),
  prior_booking_active_businesses: z.number(),
  repeat_booking_businesses: z.number(),
  email_queue: z.number(),
  email_failed: z.number(),
  workflow_failed: z.number().optional(),
  workflow_queued: z.number().optional(),
  industries: z.array(z.object({ industry: z.string(), businesses: z.number() })),
  daily: z.array(z.object({ day: z.string(), bookings: z.number() })),
  usage: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      branches: z.number(),
      members: z.number(),
      bookings: z.number(),
    }),
  ),
});
