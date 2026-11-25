import 'server-only';
import { z } from 'zod';
import { describeIssues } from './errors';

/** Server-only configuration (secrets). Importing this from client code fails the build. */
const serverSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    SUPABASE_SECRET_KEY: z.string().min(20),
    RESEND_API_KEY: z.string().min(10).optional(),
    RESEND_WEBHOOK_SECRET: z.string().min(10).optional(),
    CRON_SECRET: z.string().min(32).optional(),
    EMAIL_PROVIDER: z.enum(['resend', 'mailpit', 'console', 'fake']).optional(),
    EMAIL_FROM: z.string().min(3).default('ServiceOps <no-reply@notify.example.com>'),
    EMAIL_REPLY_TO: z.email().optional(),
    // Recipient allow-list for providers that deliver externally (resend). Empty = nobody; `*` = everyone
    // (production only). See src/modules/email/recipients.ts (D7-5).
    EMAIL_ALLOWED_RECIPIENTS: z.string().default(''),
    MAILPIT_URL: z.url().optional(),
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
    INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
    AUTH_HASH_PEPPER: z.string().min(32).optional(),
  })
  .superRefine((env, ctx) => {
    // In production nothing about email may be implicit: a silent fallback would misroute or drop mail.
    if (env.NODE_ENV === 'production' && !env.EMAIL_PROVIDER)
      ctx.addIssue({ code: 'custom', path: ['EMAIL_PROVIDER'], message: 'required in production' });
    // The local catcher and the test double never run on a Vercel deployment.
    if (env.VERCEL_ENV && (env.EMAIL_PROVIDER === 'mailpit' || env.EMAIL_PROVIDER === 'fake'))
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'not allowed on Vercel deployments',
      });
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'required when EMAIL_PROVIDER=resend',
      });
  })
  .transform((env) => ({ ...env, EMAIL_PROVIDER: env.EMAIL_PROVIDER ?? ('mailpit' as const) }));

export type ServerEnv = z.infer<typeof serverSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverSchema.safeParse(source);
  if (!result.success) throw new Error(`Invalid server environment: ${describeIssues(result.error)}`);
  return result.data;
}
