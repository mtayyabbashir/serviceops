import 'server-only';
import { z } from 'zod';
import { describeIssues } from './errors';

/**
 * Server-only configuration (secrets). Importing this from client code fails the build.
 * Email settings are validated separately (`./email.ts`, FEAT-007 review MN-2), so an email
 * misconfiguration can't break sign-in or anything else that uses the admin client.
 */
const serverSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SUPABASE_SECRET_KEY: z.string().min(20),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  AUTH_HASH_PEPPER: z.string().min(32).optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverSchema.safeParse(source);
  if (!result.success) throw new Error(`Invalid server environment: ${describeIssues(result.error)}`);
  return result.data;
}
