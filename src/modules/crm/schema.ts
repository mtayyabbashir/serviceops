import { z } from 'zod';

export const leadSources = [
  'whatsapp',
  'website',
  'walk_in',
  'referral',
  'social',
  'phone',
  'other',
] as const;
const id = z.uuid();
const optionalId = z.union([id, z.literal('')]);
const version = z.number().int().positive();
const contact = {
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30),
  email: z.union([z.email().max(254), z.literal('')]),
  source: z.enum(leadSources),
  branchId: optionalId,
  assigneeId: optionalId,
  stageId: optionalId,
  valuePaisa: z.number().int().min(0).max(100000000000),
  probability: z.number().int().min(0).max(100),
};
const lead = { leadId: id, version };
const stage = { name: z.string().trim().min(1).max(60), position: z.number().int().min(1).max(1000) };
export const crmPayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('initialize') }),
  z.object({ op: z.literal('create'), ...contact }),
  z.object({ op: z.literal('edit'), ...contact, ...lead }),
  z.object({ op: z.literal('stage_create'), ...stage }),
  z.object({ op: z.literal('stage_edit'), stageId: id, ...stage }),
  z.object({ op: z.literal('stage_archive'), stageId: id }),
  z.object({ op: z.literal('move'), ...lead, stageId: id }),
  z.object({ op: z.literal('lose'), ...lead, reason: z.string().trim().min(3).max(250) }),
  z.object({ op: z.literal('archive'), ...lead }),
  z.object({ op: z.literal('reactivate'), ...lead }),
  z.object({ op: z.literal('convert'), ...lead, customerId: optionalId }),
  z.object({
    op: z.literal('book'),
    ...lead,
    branchId: id,
    serviceId: id,
    staffId: id,
    startsAt: z.iso.datetime({ offset: true }),
  }),
  z.object({
    op: z.literal('activity'),
    leadId: id,
    kind: z.enum(['note', 'call', 'meeting', 'email', 'whatsapp']),
    body: z.string().trim().min(1).max(1000),
  }),
  z.object({
    op: z.literal('followup'),
    leadId: id,
    title: z.string().trim().min(1).max(150),
    dueAt: z.iso.datetime({ offset: true }),
  }),
  z.object({ op: z.literal('finish_followup'), followupId: id, status: z.enum(['done', 'cancelled']) }),
]);
export const crmInput = z.object({ tenant: z.string().min(2).max(100), key: id, payload: crmPayload });
