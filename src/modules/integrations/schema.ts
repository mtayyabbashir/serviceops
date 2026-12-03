import { z } from 'zod';

export const scopes = ['branches.read', 'services.read', 'appointments.read'] as const;
export const hookEvents = ['appointment.created', 'appointment.status_changed'] as const;
const id = z.uuid();
const branch = z.union([id, z.literal('')]);
const name = z.string().trim().min(1).max(100);
const keyFields = {
  name,
  branchId: branch,
  scopes: z.array(z.enum(scopes)).min(1).max(3),
  expiresAt: z.iso.datetime({ offset: true }),
};
export const commandSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('key_create'), ...keyFields }),
  z.object({ op: z.literal('key_rotate'), id, ...keyFields }),
  z.object({ op: z.literal('key_revoke'), id }),
  z.object({
    op: z.literal('hook_create'),
    name,
    branchId: branch,
    destination: z
      .string()
      .max(500)
      .regex(/^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/%-]*)?$/),
    events: z.array(z.enum(hookEvents)).min(1).max(2),
  }),
  z.object({
    op: z.enum(['hook_enable', 'hook_disable', 'hook_rotate']),
    id,
    version: z.number().int().positive(),
  }),
]);
export const keyList = z.array(
  z.object({
    id,
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(z.enum(scopes)),
    branch_id: id.nullable(),
    expires_at: z.string(),
    revoked_at: z.string().nullable(),
    created_at: z.string(),
    last_used_at: z.string().nullable(),
  }),
);
export const readResponse = z.object({
  status: z.number().int(),
  data: z.array(z.record(z.string(), z.unknown())).optional(),
  next_cursor: id.nullish(),
});
export const deliveryList = z.array(
  z.object({
    id,
    tenant_id: id,
    lease: id,
    hook_id: id,
    signing_version: z.number().int().positive(),
    destination: z.string(),
    payload: z.record(z.string(), z.unknown()),
  }),
);
export const slugSchema = z.string().regex(/^[a-z0-9-]{2,63}$/);
