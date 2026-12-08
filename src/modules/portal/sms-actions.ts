'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { consumeAttempt } from '@/modules/identity/security-events';
import { clientIp } from '@/modules/identity/request-context';
import { emailFingerprint } from '@/modules/identity/hash';
import { dashboardSchema } from './service';
import { slugSchema } from './schema';
import { verifyRequest } from './sms';
import { requireModule } from '@/modules/access/require-module';

type State = { ok?: boolean; message?: string };
async function context(slug: string) {
  if (!slugSchema.safeParse(slug).success || process.env.PORTAL_SMS_ENABLED !== 'true')
    throw new Error('disabled');
  const db = await createSupabaseServerClient();
  const auth = await db.auth.getUser();
  if (!auth.data.user) throw new Error('unauthorized');
  const result = await db.rpc('portal_dashboard', { p_slug: slug });
  const d = dashboardSchema.parse(result.data);
  if (result.error || !d.registered || !/^\+923[0-9]{9}$/.test(d.profile.phone))
    throw new Error('invalid_phone');
  return { user: auth.data.user.id, phone: d.profile.phone, admin: createSupabaseAdminClient() };
}
export async function sendPhoneCode(slug: string, _state: State, _form: FormData): Promise<State> {
  requireModule('portal');
  try {
    const c = await context(slug);
    if (
      !(await consumeAttempt('portal.sms:user:' + c.user, 3, 3600)) ||
      !(await consumeAttempt('portal.sms:phone:' + emailFingerprint(c.phone), 3, 3600)) ||
      !(await consumeAttempt('portal.sms:ip:' + (await clientIp()), 8, 3600)) ||
      !(await consumeAttempt('portal.sms:global', 50, 3600))
    )
      return { message: 'Too many verification requests. Try later.' };
    const r = await verifyRequest('Verifications', { To: c.phone, Channel: 'sms' });
    if (r.status !== 'pending' || r.to !== c.phone) throw new Error('provider_response');
    const saved = await c.admin.rpc('portal_phone_record', {
      p_slug: slug,
      p_user_id: c.user,
      p_phone: c.phone,
      p_sid: r.sid,
      p_approved: false,
    });
    if (saved.error || !saved.data) throw new Error('challenge_not_recorded');
    return {
      ok: true,
      message: 'Verification code requested. Enter the code received on your registered mobile.',
    };
  } catch {
    return { message: 'SMS verification is unavailable. Contact the business or try again later.' };
  }
}
export async function confirmPhoneCode(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const code = z
    .string()
    .regex(/^\d{4,10}$/)
    .safeParse(form.get('code'));
  if (!code.success) return { message: 'Enter the verification code.' };
  try {
    const c = await context(slug);
    if (!(await consumeAttempt('portal.sms.check:' + c.user, 5, 900)))
      return { message: 'Too many attempts.' };
    const challenge = await c.admin.rpc('portal_phone_challenge', { p_slug: slug, p_user_id: c.user });
    if (challenge.error || !challenge.data) return { message: 'Request a new verification code.' };
    const r = await verifyRequest('VerificationCheck', { VerificationSid: challenge.data, Code: code.data });
    if (r.status !== 'approved' || r.sid !== challenge.data || r.to !== c.phone)
      return { message: 'Invalid or expired code.' };
    const saved = await c.admin.rpc('portal_phone_record', {
      p_slug: slug,
      p_user_id: c.user,
      p_phone: c.phone,
      p_sid: r.sid,
      p_approved: true,
    });
    if (saved.error || !saved.data) return { message: 'Verification expired. Request a new code.' };
    revalidatePath('/portal/' + slug);
    return { ok: true, message: 'Mobile number verified.' };
  } catch {
    return { message: 'Unable to verify code. Try again.' };
  }
}
