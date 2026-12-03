import { z } from 'zod';

export const priorities = ['low', 'medium', 'high', 'urgent'] as const;
export const categories = ['technical', 'billing', 'account', 'feature_request', 'general'] as const;
export const statuses = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'] as const;
const id = z.uuid();
const version = z.number().int().positive();
const ticket = { ticketId: id, version, side: z.enum(['tenant', 'staff']) };
const body = z.string().trim().min(1).max(5000);
const category = z.enum(categories);
const priority = z.enum(priorities);
export const supportPayload = z
  .discriminatedUnion('op', [
    z.object({
      op: z.literal('create'),
      slug: z.string().regex(/^[a-z0-9-]{2,63}$/),
      subject: z.string().trim().min(3).max(160),
      category,
      priority,
      body,
    }),
    z.object({ op: z.literal('reply'), ...ticket, body, internal: z.boolean() }),
    z.object({ op: z.literal('assign'), ...ticket, assigneeId: z.union([id, z.literal('')]) }),
    z.object({ op: z.enum(['claim', 'reopen', 'escalate']), ...ticket }),
    z.object({ op: z.literal('priority'), ...ticket, priority }),
    z.object({
      op: z.literal('status'),
      ...ticket,
      status: z.enum(['in_progress', 'waiting_customer', 'resolved', 'closed']),
    }),
    z.object({
      op: z.literal('rate'),
      ...ticket,
      rating: z.number().int().min(1).max(5),
      comment: z.string().trim().max(500),
    }),
    z.object({
      op: z.literal('agent_save'),
      userId: id,
      name: z.string().trim().min(2).max(100),
      active: z.boolean(),
    }),
    z.object({
      op: z.literal('sla_save'),
      priority,
      version,
      responseMinutes: z.number().int().min(5).max(10080),
      resolutionMinutes: z.number().int().min(5).max(43200),
    }),
    z.object({
      op: z.literal('article_save'),
      articleId: z.union([id, z.literal('')]),
      version: z.number().int().nonnegative(),
      title: z.string().trim().min(3).max(160),
      category,
      body: z.string().trim().min(1).max(20000),
    }),
    z.object({
      op: z.literal('article_status'),
      articleId: id,
      version,
      status: z.enum(['draft', 'published', 'archived']),
    }),
  ])
  .superRefine((p, ctx) => {
    if (p.op === 'sla_save' && p.resolutionMinutes < p.responseMinutes)
      ctx.addIssue({
        code: 'custom',
        path: ['resolutionMinutes'],
        message: 'Resolution must not precede first response.',
      });
    if (p.op === 'reply' && p.side === 'tenant' && p.internal)
      ctx.addIssue({ code: 'custom', path: ['internal'], message: 'Internal notes require support access.' });
  });
export const commandInput = z.object({ key: id, payload: supportPayload });
export const accessSchema = z.object({ admin: z.boolean(), agent: z.boolean(), member: z.boolean() });
export const summarySchema = z.object({
  total: z.number(),
  open: z.number(),
  unassigned: z.number(),
  escalated: z.number(),
  resolved: z.number(),
  response_breached: z.number(),
  resolution_breached: z.number(),
  average_rating: z.number().nullable(),
  ratings: z.number(),
  avg_response_minutes: z.number().nullable(),
  avg_resolution_minutes: z.number().nullable(),
});
export const local = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
