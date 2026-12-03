import { z } from 'zod';

const id = z.uuid();
const fields = {
  title: z.string().trim().min(1).max(150),
  description: z.string().trim().max(2000),
  assigneeId: id,
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  dueAt: z.iso.datetime({ offset: true }),
  requiresApproval: z.boolean(),
};
const task = { taskId: id, version: z.number().int().positive() };
const note = z.string().trim().max(1000);
const reason = note.min(3);

export const taskPayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), branchId: id, ...fields }),
  z.object({ op: z.literal('edit'), ...task, ...fields }),
  z.object({ op: z.literal('start'), ...task }),
  z.object({ op: z.literal('submit'), ...task, note }),
  z.object({ op: z.literal('approve'), ...task, note }),
  z.object({ op: z.literal('reject'), ...task, note: reason }),
  z.object({ op: z.literal('cancel'), ...task, note: reason }),
  z.object({ op: z.literal('reopen'), ...task, note: reason }),
  z.object({ op: z.literal('comment'), taskId: id, note: note.min(1) }),
]);

export const taskInput = z.object({
  tenant: z.string().min(2).max(100),
  key: id,
  payload: taskPayload,
});
