'use server';
import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { commandSchema, slugSchema } from './schema';
import { approvedDestination, makeApiKey, signingSecret } from './credentials';

export async function changeIntegration(
  slug: string,
  input: unknown,
): Promise<{ ok: boolean; message: string; secret?: string }> {
  const parsed = commandSchema.safeParse(input);
  if (!slugSchema.safeParse(slug).success || !parsed.success)
    return { ok: false, message: 'Check required fields and expiry.' };
  const w = await requireWorkspace(slug, '/app/' + slug + '/integrations');
  if (!w.permissions.has('settings.manage')) return { ok: false, message: 'Access denied.' };
  const db = await createSupabaseServerClient();
  if (!(await db.auth.getUser()).data.user) return { ok: false, message: 'Sign in first.' };
  const p = parsed.data;
  let secret: string | undefined;
  let payload: typeof p | (typeof p & { prefix: string; hash: string }) = p;
  if (p.op === 'key_create' || p.op === 'key_rotate') {
    const generated = makeApiKey();
    secret = generated.token;
    payload = { ...p, prefix: generated.prefix, hash: generated.hash, scopes: [...new Set(p.scopes)].sort() };
  }
  if (p.op === 'hook_create' || p.op === 'hook_enable' || p.op === 'hook_rotate') {
    try {
      signingSecret('configuration-check', 1);
    } catch {
      return { ok: false, message: 'Webhook signing is not configured.' };
    }
    let destination: string;
    if (p.op === 'hook_create') destination = p.destination;
    else {
      const r = await db
        .from('integration_hooks')
        .select('destination')
        .eq('tenant_id', w.tenant.id)
        .eq('id', p.id)
        .maybeSingle();
      if (r.error || !r.data) return { ok: false, message: 'Webhook unavailable.' };
      destination = r.data.destination;
    }
    if (!approvedDestination(w.tenant.id, destination))
      return { ok: false, message: 'Destination is not on the platform-approved list for this business.' };
  }
  const r = await db.rpc('integration_command', {
    p_tenant_id: w.tenant.id,
    p_request_id: randomUUID(),
    p_payload: payload,
  });
  if (r.error || !r.data)
    return {
      ok: false,
      message: 'Operation refused. Check organization permissions, MFA, scopes, expiry and current version.',
    };
  if (p.op === 'hook_create' || p.op === 'hook_rotate') {
    const h = await db
      .from('integration_hooks')
      .select('signing_version')
      .eq('tenant_id', w.tenant.id)
      .eq('id', r.data)
      .single();
    if (h.error) return { ok: true, message: 'Saved; signing secret unavailable. Rotate before enabling.' };
    secret = signingSecret(r.data, h.data.signing_version);
  }
  revalidatePath('/app/' + slug + '/integrations');
  return {
    ok: true,
    message: secret ? 'Saved. Copy the credential now; it will not be displayed again.' : 'Saved.',
    ...(secret ? { secret } : {}),
  };
}
