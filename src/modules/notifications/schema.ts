import { z } from 'zod';

export const categories = [
  'appointments',
  'finance',
  'workforce',
  'tasks',
  'inventory',
  'crm',
  'packages',
  'messaging',
  'reports',
] as const;
export const priorities = ['low', 'normal', 'high', 'urgent'] as const;
export const notificationInput = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  payload: z.discriminatedUnion('op', [
    z.object({ op: z.literal('read'), notificationId: z.uuid() }),
    z.object({ op: z.literal('unread'), notificationId: z.uuid() }),
    z.object({ op: z.literal('archive'), notificationId: z.uuid() }),
    z.object({ op: z.literal('restore'), notificationId: z.uuid() }),
    z.object({ op: z.literal('read_all') }),
    z.object({ op: z.literal('preference'), category: z.enum(categories), enabled: z.boolean() }),
    z.object({ op: z.literal('refresh') }),
  ]),
});
export type NotificationPayload = z.infer<typeof notificationInput>['payload'];
