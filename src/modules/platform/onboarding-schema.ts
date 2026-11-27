import { z } from 'zod';

const clean = (v: string) => v.replace(/\s+/g, ' ').trim();
const personName = z.string().transform(clean).pipe(z.string().min(1).max(80));
export const onboardingInput = z.object({
  name: z.string().transform(clean).pipe(z.string().min(2).max(120)),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/),
  industry: z.string().transform(clean).pipe(z.string().min(2).max(80)),
  plan: z.enum(['starter', 'growth', 'enterprise']),
  branchName: z.string().transform(clean).pipe(z.string().min(2).max(120)),
  branchCity: z.string().transform(clean).pipe(z.string().min(2).max(80)),
  branchAddress: z.string().transform(clean).pipe(z.string().max(300)),
  ownerEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  ownerFirst: personName,
  ownerLast: personName,
});
export type BusinessOnboardingInput = z.input<typeof onboardingInput>;
