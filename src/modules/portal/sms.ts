import 'server-only';
import { z } from 'zod';

const config = z.object({
  TWILIO_ACCOUNT_SID: z.string().regex(/^AC[0-9a-fA-F]{32}$/),
  TWILIO_AUTH_TOKEN: z.string().min(20),
  TWILIO_VERIFY_SERVICE_SID: z.string().regex(/^VA[0-9a-fA-F]{32}$/),
});
const resultSchema = z.object({
  sid: z.string().regex(/^VE[0-9a-fA-F]{32}$/),
  to: z.string(),
  status: z.string(),
});

export async function verifyRequest(
  operation: 'Verifications' | 'VerificationCheck',
  fields: Record<string, string>,
) {
  if (process.env.PORTAL_SMS_ENABLED !== 'true') throw new Error('sms_disabled');
  const c = config.parse(process.env);
  const auth = Buffer.from(c.TWILIO_ACCOUNT_SID + ':' + c.TWILIO_AUTH_TOKEN).toString('base64');
  const response = await fetch(
    'https://verify.twilio.com/v2/Services/' + c.TWILIO_VERIFY_SERVICE_SID + '/' + operation,
    {
      method: 'POST',
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) throw new Error('verification_provider_refused');
  return resultSchema.parse(await response.json());
}
