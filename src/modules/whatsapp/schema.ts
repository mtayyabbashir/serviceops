import { z } from 'zod';

export const whatsappInput = z.object({
  tenant: z.string().min(2).max(100),
  key: z.uuid(),
  payload: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('settings'),
      enabled: z.boolean(),
      confirmations: z.boolean(),
      reminders: z.boolean(),
      reminderHours: z.number().int().min(1).max(168),
      version: z.number().int().positive(),
    }),
    z.object({
      op: z.literal('consent'),
      customerId: z.uuid(),
      optedIn: z.boolean(),
      source: z.enum(['written', 'verbal', 'online', 'withdrawal']),
      confirmed: z.boolean(),
    }),
  ]),
});
