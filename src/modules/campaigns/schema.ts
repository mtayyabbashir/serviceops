import { z } from 'zod';

const id = z.uuid();
const version = z.number().int().positive();
export const segments = ['all', 'standard', 'returning', 'vip', 'lapsed'] as const;
const text = (max: number) => z.string().trim().min(1).max(max);
const template = {
  name: text(100),
  subject: text(120).refine((s) => !/[\u0000-\u001f\u007f]/.test(s)),
  body: text(1800),
};
const campaign = {
  name: text(100),
  templateId: id,
  segment: z.enum(segments),
  branchId: z.union([id, z.literal('')]),
};
export const campaignInput = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  key: id,
  payload: z.discriminatedUnion('op', [
    z.object({ op: z.literal('template_create'), ...template }),
    z.object({ op: z.literal('template_edit'), templateId: id, version, ...template }),
    z.object({ op: z.literal('template_archive'), templateId: id, version }),
    z.object({ op: z.literal('create'), ...campaign }),
    z.object({ op: z.literal('edit'), campaignId: id, version, ...campaign }),
    z.object({
      op: z.literal('schedule'),
      campaignId: id,
      version,
      scheduledAt: z.iso.datetime({ offset: true }),
      templateVersion: version,
      expectedCount: z.number().int().min(1).max(500),
      confirmed: z.literal(true),
    }),
    z.object({ op: z.literal('cancel'), campaignId: id, version }),
    z.object({
      op: z.literal('consent'),
      customerId: id,
      optedIn: z.boolean(),
      source: z.enum(['written', 'verbal', 'online', 'withdrawal']),
      confirmed: z.boolean(),
    }),
  ]),
});
