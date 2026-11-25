import { z } from 'zod';
import { describeIssues } from './errors';

/** Public configuration (safe in the browser bundle; protected by RLS). docs/ENVIRONMENTS.md §2. */
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  NEXT_PUBLIC_APP_URL: z.url(),
});

export type PublicEnv = z.infer<typeof publicSchema>;

export function parsePublicEnv(source: Record<string, string | undefined>): PublicEnv {
  const result = publicSchema.safeParse(source);
  if (!result.success) throw new Error(`Invalid public environment: ${describeIssues(result.error)}`);
  return result.data;
}
