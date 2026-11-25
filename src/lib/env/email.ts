import 'server-only';
import { z } from 'zod';
import { describeIssues } from './errors';

/**
 * Email configuration (FEAT-007). Parsed only by the email module, so a mistake here fails email
 * delivery loudly without affecting sign-in or other privileged operations (review MN-2).
 */
const emailSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
    RESEND_API_KEY: z.string().min(10).optional(),
    RESEND_WEBHOOK_SECRET: z.string().min(10).optional(),
    CRON_SECRET: z.string().min(32).optional(),
    EMAIL_PROVIDER: z.enum(['resend', 'mailpit', 'console', 'fake']).optional(),
    EMAIL_FROM: z.string().min(3).default('ServiceOps <no-reply@notify.example.com>'),
    EMAIL_REPLY_TO: z.email().optional(),
    // Allow-list for providers that deliver externally (resend): exact addresses or `*@domain`.
    // Empty = nobody. Everyone needs EMAIL_ALLOW_ALL_RECIPIENTS=true (production only, D7-5, MN-3).
    EMAIL_ALLOWED_RECIPIENTS: z.string().default(''),
    EMAIL_ALLOW_ALL_RECIPIENTS: z.enum(['true', 'false']).default('false'),
    MAILPIT_URL: z.url().optional(),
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
    // A bare `*` in the list is refused: allowing everyone must be a separate, explicit switch.
    if (env.EMAIL_ALLOWED_RECIPIENTS.split(',').some((e) => e.trim() === '*'))
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_ALLOWED_RECIPIENTS'],
        message: 'use EMAIL_ALLOW_ALL_RECIPIENTS=true instead of *',
      });
  })
  .transform((env) => ({
    ...env,
    EMAIL_PROVIDER: env.EMAIL_PROVIDER ?? ('mailpit' as const),
    EMAIL_ALLOW_ALL_RECIPIENTS: env.EMAIL_ALLOW_ALL_RECIPIENTS === 'true',
  }));

export type EmailEnv = z.infer<typeof emailSchema>;

export function parseEmailEnv(source: Record<string, string | undefined>): EmailEnv {
  const result = emailSchema.safeParse(source);
  if (!result.success) throw new Error(`Invalid email environment: ${describeIssues(result.error)}`);
  return result.data;
}
