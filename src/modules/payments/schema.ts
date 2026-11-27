import { z } from 'zod';
export const paymentInput = z.object({
  tenant: z.string().min(2).max(100),
  appointmentId: z.string().uuid(),
  amount: z
    .string()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter a positive rupee amount with up to two decimal places.'),
  method: z.enum(['cash', 'bank_transfer', 'card', 'jazzcash', 'easypaisa', 'other']),
  reference: z.string().max(120).default(''),
  idempotencyKey: z.string().uuid(),
});
export function rupeesToPaisa(amount: string): number {
  const [r, p = ''] = amount.split('.');
  return Number(r) * 100 + Number(p.padEnd(2, '0'));
}
