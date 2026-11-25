import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getAssurance, getClaims, requireMfaPassed } from '@/modules/tenancy/context';

export interface PlatformViewer {
  id: string;
  email: string;
  name: string;
}

/** Whether the caller holds an active platform grant (routing only: data access also needs aal2). */
export const hasPlatformGrant = cache(async (): Promise<boolean> => {
  const claims = await getClaims();
  if (!claims?.sub) return false;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('my_platform_access');
  if (error) throw new Error(`my_platform_access failed: ${error.code}`);
  return data === true;
});

/**
 * The single gate for every platform page and action (FR-008-03, D8-1): signed in, second step passed,
 * an active platform grant (otherwise 404), and a verified authenticator (otherwise the set-up page).
 * The database enforces the same rules on its own (`private.is_platform_admin()` requires aal2).
 */
export async function requirePlatformAdmin(
  path: string,
  opts: { allowSetup?: boolean } = {},
): Promise<PlatformViewer> {
  await requireMfaPassed(path);
  if (!(await hasPlatformGrant())) notFound();
  const { aal, hasVerifiedFactor } = await getAssurance();
  if (!hasVerifiedFactor || aal !== 'aal2') {
    if (!opts.allowSetup) redirect('/platform/security');
  }
  const claims = (await getClaims())!;
  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select('first_name, last_name')
    .eq('id', claims.sub)
    .maybeSingle();
  const email = typeof claims.email === 'string' ? claims.email : '';
  return {
    id: claims.sub,
    email,
    name: [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || email,
  };
}
