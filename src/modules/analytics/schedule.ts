import { z } from 'zod';

const uuid = z.uuid();
const version = z.number().int().positive();
const fields = {
  branchId: z.union([uuid, z.literal('')]),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  localTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().min(1).max(100),
  dayOfWeek: z.number().int().min(1).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
};

const payload = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('create'), ...fields }),
    z.object({ op: z.literal('edit'), scheduleId: uuid, version, ...fields }),
    z.object({ op: z.literal('pause'), scheduleId: uuid, version }),
    z.object({ op: z.literal('resume'), scheduleId: uuid, version }),
  ])
  .refine((v) => {
    if (v.op !== 'create' && v.op !== 'edit') return true;
    return (
      (v.frequency === 'weekly') === (v.dayOfWeek !== undefined) &&
      (v.frequency === 'monthly') === (v.dayOfMonth !== undefined)
    );
  });

export const scheduleInput = z.object({ tenant: z.string().min(2).max(100), key: uuid, payload });
