'use server';
import { requireModule } from '@/modules/access/require-module';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createEmailService, deliverOutboxAfterResponse } from '@/modules/email/server';
import { consumeAttempt, allowLoginAttempt, clearAttempts, keys } from '@/modules/identity/security-events';
import { clientIp, padTo } from '@/modules/identity/request-context';
import { emailFingerprint } from '@/modules/identity/hash';
import { requireWorkspace } from '@/modules/tenancy/context';
import {
  slugSchema,
  emailSchema,
  passwordSchema,
  profileSchema,
  portalPayload,
  adminPayload,
} from './schema';

// `email` echoes the caller's own normalised input on the neutral answer, so the next step can show it.
type State = { ok?: boolean; message?: string; email?: string };
const base = (slug: string) => '/portal/' + slug;

export async function registerEmail(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const started = Date.now();
  const parsed = emailSchema.safeParse(form.get('email'));
  const neutral = {
    email: parsed.success ? parsed.data : undefined,
    ok: true,
    message:
      'If registration is available for this email, a verification code will be sent. If you already have an account, sign in or reset your password.',
  };
  if (!slugSchema.safeParse(slug).success || !parsed.success)
    return { message: 'Enter a valid email address.' };
  try {
    const email = parsed.data;
    const db = await createSupabaseServerClient();
    const business = await db.rpc('portal_business', { p_slug: slug });
    if (!business.data?.length || process.env.PORTAL_SIGNUP_ENABLED !== 'true')
      return { message: 'Customer registration is currently unavailable.' };
    if (
      !(await consumeAttempt('portal.signup.ip:' + (await clientIp()), 10, 3600)) ||
      !(await consumeAttempt('portal.signup.email:' + emailFingerprint(email), 3, 3600))
    )
      return neutral;
    const admin = createSupabaseAdminClient();
    const eligible = await admin.rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: email,
      p_operation: 'signup',
    });
    if (eligible.error || !eligible.data) return neutral;
    const sender = createEmailService();
    const auth = await admin.auth.admin.generateLink({
      type: 'signup',
      email,
      password: randomUUID() + randomUUID(),
    });
    if (!auth.error && auth.data.properties.email_otp && auth.data.user) {
      const enrolled = await admin.rpc('portal_enroll', {
        p_slug: slug,
        p_user_id: auth.data.user.id,
        p_email: email,
      });
      if (enrolled.error || !enrolled.data) return neutral;
      await sender.enqueue({
        type: 'system_notice',
        to: email,
        variables: {
          heading: 'Verify your ServiceOps customer account',
          message:
            'Your registration verification code is ' +
            auth.data.properties.email_otp +
            '. Enter it only on the customer registration screen. If you did not request this, ignore this message.',
        },
        idempotencyKey: 'portal-signup:' + randomUUID(),
        tenantId: business.data[0]!.tenant_id,
        recipientUserId: auth.data.user.id,
      });
      deliverOutboxAfterResponse();
    }
  } catch {
    /* generic response prevents enumeration */
  } finally {
    await padTo(started, 700);
  }
  return neutral;
}

export async function verifyRegistration(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const parsed = z
    .object({ email: emailSchema, code: z.string().regex(/^\d{6,10}$/), password: passwordSchema })
    .safeParse({ email: form.get('email'), code: form.get('code'), password: form.get('password') });
  if (!slugSchema.safeParse(slug).success || !parsed.success || process.env.PORTAL_SIGNUP_ENABLED !== 'true')
    return { message: 'Check your email, verification code and password (12 characters minimum).' };
  try {
    const db = await createSupabaseServerClient();
    const business = await db.rpc('portal_business', { p_slug: slug });
    if (
      !business.data?.length ||
      !(await consumeAttempt('portal.verify.ip:' + (await clientIp()), 15, 900)) ||
      !(await consumeAttempt('portal.verify.email:' + emailFingerprint(parsed.data.email), 5, 900))
    )
      return { message: 'Verification unavailable. Try again later.' };
    const eligible = await createSupabaseAdminClient().rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: parsed.data.email,
      p_operation: 'signup',
    });
    if (eligible.error || !eligible.data) return { message: 'Verification code is invalid or expired.' };
    const auth = await db.auth.verifyOtp({
      email: parsed.data.email,
      token: parsed.data.code,
      type: 'signup',
    });
    if (auth.error || !auth.data.user) return { message: 'Verification code is invalid or expired.' };
    const setup = await createSupabaseAdminClient().rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: parsed.data.email,
      p_operation: 'setup',
    });
    if (setup.error || !setup.data) {
      await db.auth.signOut({ scope: 'local' });
      return { message: 'Registration could not be completed. Use the regular sign-in process.' };
    }
    const update = await db.auth.updateUser({ password: parsed.data.password });
    if (update.error) {
      await db.auth.signOut({ scope: 'local' });
      return { message: 'Password setup failed. Use password recovery to complete your account.' };
    }
  } catch {
    return { message: 'Registration unavailable. Try again.' };
  }
  redirect(base(slug));
}

export async function portalLogin(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const p = z
    .object({ email: emailSchema, password: z.string().min(1).max(200) })
    .safeParse({ email: form.get('email'), password: form.get('password') });
  if (!slugSchema.safeParse(slug).success || !p.success) return { message: 'Enter email and password.' };
  const started = Date.now();
  try {
    if (!(await allowLoginAttempt(p.data.email, await clientIp())))
      return { message: 'Too many attempts. Try later.' };
    const db = await createSupabaseServerClient();
    const result = await db.auth.signInWithPassword(p.data);
    if (result.error || !result.data.user) return { message: 'Email or password is incorrect.' };
    await clearAttempts(keys.loginEmail(p.data.email));
  } catch {
    return { message: 'Sign-in unavailable.' };
  } finally {
    await padTo(started, 700);
  }
  redirect(base(slug));
}

export async function portalLogout(slug: string) {
  requireModule('portal');
  if (!slugSchema.safeParse(slug).success) return;
  const db = await createSupabaseServerClient();
  await db.auth.signOut({ scope: 'local' });
  redirect(base(slug) + '/login');
}

export async function completeProfile(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const p = profileSchema.safeParse({ name: form.get('name'), phone: form.get('phone') });
  if (!slugSchema.safeParse(slug).success || !p.success)
    return { message: 'Enter your name and Pakistan phone number in +92 format.' };
  const db = await createSupabaseServerClient();
  const auth = await db.auth.getUser();
  if (!auth.data.user) return { message: 'Sign in first.' };
  const { data, error } = await db.rpc('portal_register', {
    p_slug: slug,
    p_name: p.data.name,
    p_phone: p.data.phone,
  });
  if (error) return { message: 'Unable to register. Contact the business if the problem continues.' };
  revalidatePath(base(slug));
  return {
    ok: true,
    message:
      data === 'review_required'
        ? 'Your registration requires identity review by the business. Contact the business to verify your existing record.'
        : 'Profile registered.',
  };
}

export async function runPortalCommand(slug: string, key: string, input: unknown): Promise<State> {
  requireModule('portal');
  const p = portalPayload.safeParse(input);
  if (!slugSchema.safeParse(slug).success || !z.uuid().safeParse(key).success || !p.success)
    return { message: 'Check the required fields.' };
  const db = await createSupabaseServerClient();
  const auth = await db.auth.getUser();
  if (!auth.data.user) return { message: 'Sign in first.' };
  const { error } = await db.rpc('portal_command', { p_slug: slug, p_request_id: key, p_payload: p.data });
  if (error)
    return {
      message:
        error.message === 'contact_business'
          ? 'Contact the business to change this booking (paid, package-linked or within 24 hours).'
          : 'Unable to complete your request. The slot may no longer be available. Refresh and try again.',
    };
  revalidatePath(base(slug));
  return { ok: true, message: 'Saved successfully.' };
}

export async function portalAdmin(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const op = form.get('op');
  const p = adminPayload.safeParse(
    op === 'settings'
      ? { op, enabled: form.has('enabled') }
      : op === 'approve'
        ? {
            op,
            requestId: form.get('requestId'),
            customerId: form.get('customerId'),
            verified: form.has('verified'),
          }
        : { op, requestId: form.get('requestId') },
  );
  if (!p.success || !slugSchema.safeParse(slug).success)
    return { message: 'Check required fields and identity verification.' };
  const w = await requireWorkspace(slug, '/app/' + slug + '/portal');
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc('portal_admin', { p_tenant_id: w.tenant.id, p_payload: p.data });
  if (error) {
    if (error.message === 'staff_account')
      return {
        message:
          'This request comes from a staff account. Staff logins cannot be linked to customer records.',
      };
    if (error.message === 'second_approver_required')
      return {
        message:
          'You recently set this customer’s email or phone, so another staff member must approve this link.',
      };
    return { message: 'Operation refused. Check permissions, MFA and matching identity.' };
  }
  revalidatePath('/app/' + slug + '/portal');
  return { ok: true, message: 'Saved.' };
}

export async function requestPortalReset(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const started = Date.now();
  const email = emailSchema.safeParse(form.get('email'));
  const neutral = {
    email: email.success ? email.data : undefined,
    ok: true,
    message:
      'If an eligible customer account exists, a recovery code will be sent. Staff and MFA-enabled accounts should use the regular password recovery process.',
  };
  if (!slugSchema.safeParse(slug).success || !email.success)
    return { message: 'Enter a valid email address.' };
  try {
    if (
      !(await consumeAttempt('portal.recover.ip:' + (await clientIp()), 10, 3600)) ||
      !(await consumeAttempt('portal.recover.email:' + emailFingerprint(email.data), 3, 3600))
    )
      return neutral;
    const admin = createSupabaseAdminClient();
    const eligible = await admin.rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: email.data,
      p_operation: 'recovery',
    });
    if (eligible.error || !eligible.data) return neutral;
    const sender = createEmailService();
    const auth = await admin.auth.admin.generateLink({ type: 'recovery', email: email.data });
    if (!auth.error && auth.data.properties.email_otp) {
      await sender.enqueue({
        type: 'system_notice',
        to: email.data,
        variables: {
          heading: 'Customer password recovery',
          message:
            'Your password recovery code is ' +
            auth.data.properties.email_otp +
            '. Enter it only on the customer password recovery screen. If you did not request this, ignore this message.',
        },
        idempotencyKey: 'portal-recovery:' + randomUUID(),
        recipientUserId: auth.data.user.id,
      });
      deliverOutboxAfterResponse();
    }
  } catch {
    /* neutral response */
  } finally {
    await padTo(started, 700);
  }
  return neutral;
}

export async function confirmPortalReset(slug: string, _state: State, form: FormData): Promise<State> {
  requireModule('portal');
  const p = z
    .object({ email: emailSchema, code: z.string().regex(/^\d{6,10}$/), password: passwordSchema })
    .safeParse({ email: form.get('email'), code: form.get('code'), password: form.get('password') });
  if (!slugSchema.safeParse(slug).success || !p.success)
    return { message: 'Check email, code and new password.' };
  try {
    if (
      !(await consumeAttempt('portal.reset.ip:' + (await clientIp()), 15, 900)) ||
      !(await consumeAttempt('portal.reset.email:' + emailFingerprint(p.data.email), 5, 900))
    )
      return { message: 'Try again later.' };
    const eligible = await createSupabaseAdminClient().rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: p.data.email,
      p_operation: 'recovery',
    });
    if (eligible.error || !eligible.data) return { message: 'Invalid or expired code.' };
    const db = await createSupabaseServerClient();
    const auth = await db.auth.verifyOtp({ email: p.data.email, token: p.data.code, type: 'recovery' });
    if (auth.error || !auth.data.user) return { message: 'Invalid or expired code.' };
    const again = await createSupabaseAdminClient().rpc('portal_auth_eligible', {
      p_slug: slug,
      p_email: p.data.email,
      p_operation: 'recovery',
    });
    if (again.error || !again.data) {
      await db.auth.signOut({ scope: 'local' });
      return { message: 'Use the regular password recovery process.' };
    }
    const update = await db.auth.updateUser({ password: p.data.password });
    if (update.error) {
      await db.auth.signOut({ scope: 'local' });
      return { message: 'Unable to reset password. Request a new code.' };
    }
    await db.auth.signOut({ scope: 'global' });
  } catch {
    return { message: 'Password recovery unavailable.' };
  }
  redirect(base(slug) + '/login');
}
