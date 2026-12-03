import { z } from 'zod';
const id = z.uuid();
export const catalogSchema = z.object({
  branches: z.array(z.object({ id, name: z.string(), timezone: z.string() })),
  services: z.array(
    z.object({ id, name: z.string(), price: z.number(), duration: z.number(), branchId: id }),
  ),
  staff: z.array(z.object({ id, name: z.string(), branchId: id })),
});
export const dashboardSchema = z.discriminatedUnion('registered', [
  z.object({ registered: z.literal(false) }),
  z.object({
    registered: z.literal(true),
    profile: z.object({ name: z.string(), phone: z.string(), email: z.string() }),
    appointments: z.array(
      z.object({
        id,
        version: z.number(),
        branch_id: id,
        service_id: id,
        staff_id: id,
        starts_at: z.string(),
        ends_at: z.string(),
        status: z.string(),
        price_paisa: z.number(),
        service_name: z.string(),
        branch_name: z.string(),
        staff_name: z.string(),
      }),
    ),
    invoices: z.array(
      z.object({
        id,
        appointment_id: id,
        branch_id: id,
        version: z.number(),
        total_paisa: z.number(),
        paid_paisa: z.number(),
        status: z.string(),
        created_at: z.string(),
      }),
    ),
    packages: z.array(
      z.object({
        id,
        plan_name: z.string(),
        sessions_total: z.number(),
        sessions_remaining: z.number(),
        starts_on: z.string(),
        expires_on: z.string(),
        status: z.string(),
      }),
    ),
  }),
]);
export const money = (n: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(n / 100);
export const localTime = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
