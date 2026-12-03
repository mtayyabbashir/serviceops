import { z } from 'zod';

export const eventConditions = {
  'appointment.created': ['confirmed'],
  'appointment.status_changed': [
    'confirmed',
    'checked_in',
    'in_service',
    'completed',
    'cancelled',
    'no_show',
  ],
  'payment.recorded': ['cash', 'card', 'bank_transfer', 'jazzcash', 'easypaisa', 'other'],
  'leave.requested': ['pending'],
  'leave.approved': ['approved'],
  'leave.rejected': ['rejected'],
  'customer.created': ['standard', 'returning', 'vip', 'lapsed'],
  'lead.changed': ['open', 'won', 'lost', 'archived'],
  'package.changed': ['active', 'suspended', 'cancelled', 'refunded'],
  'inventory.changed': ['low_stock', 'in_stock'],
} as const;
export const events = Object.keys(eventConditions) as [
  keyof typeof eventConditions,
  ...(keyof typeof eventConditions)[],
];
const id = z.uuid();
const version = z.number().int().positive();
const rule = {
  name: z.string().trim().min(1).max(100),
  event: z.enum(events),
  eventValue: z.string().max(32),
  branchId: z.union([id, z.literal('')]),
  action: z.enum(['create_task', 'alert']),
  title: z.string().trim().min(1).max(150),
  body: z.string().max(500),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  assigneeId: id,
  delayMinutes: z.number().int().min(0).max(10080),
  dueHours: z.number().int().min(1).max(720),
  requiresApproval: z.boolean(),
  taskRequiresApproval: z.boolean(),
};
const payload = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('create'), ...rule }),
    z.object({ op: z.literal('edit'), ruleId: id, version, ...rule }),
    z.object({ op: z.enum(['enable', 'disable', 'archive']), ruleId: id, version }),
    z.object({ op: z.enum(['approve', 'reject', 'retry', 'cancel']), runId: id, note: z.string().max(250) }),
  ])
  .superRefine((p, ctx) => {
    if (p.op === 'create' || p.op === 'edit') {
      if (p.eventValue && !(eventConditions[p.event] as readonly string[]).includes(p.eventValue))
        ctx.addIssue({ code: 'custom', path: ['eventValue'], message: 'Invalid event condition.' });
      if (p.action === 'create_task' && !p.branchId)
        ctx.addIssue({ code: 'custom', path: ['branchId'], message: 'Task actions need a branch.' });
    }
    if (p.op === 'reject' && p.note.trim().length < 3)
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'A rejection reason is required.' });
  });
export const workflowInput = z.object({ tenant: z.string().regex(/^[a-z0-9-]{2,63}$/), key: id, payload });
