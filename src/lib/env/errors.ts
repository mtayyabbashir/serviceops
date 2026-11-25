import type { z } from 'zod';

/** Lists invalid variable names only; values are never included (they may be secrets). */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => i.path.join('.') || '(root)').join(', ');
}
