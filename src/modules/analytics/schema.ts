import { z } from 'zod';

const day = z.iso.date().refine((v) => v >= '2000-01-01' && v <= '2100-01-01');
export const reportFilters = z
  .object({
    from: day,
    to: day,
    branch: z.union([z.uuid(), z.literal('')]).default(''),
  })
  .refine((v) => {
    const days = (Date.parse(v.to) - Date.parse(v.from)) / 86400000;
    return days >= 0 && days <= 365;
  }, 'Choose an inclusive date range of at most 366 days.');

export type ReportFilters = z.infer<typeof reportFilters>;
