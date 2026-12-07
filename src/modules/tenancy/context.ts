import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { isPermissionCode, type PermissionCode } from '@/modules/access/permissions';
import { isModuleEnabled, isPathDisabled } from '@/modules/access/modules';
import { mfaGate } from '@/modules/identity/mfa-policy';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export interface WorkspaceSummary {
  tenantId: string;
  slug: string;
  name: string;
  industry: string;
  plan: string;
  canAccess: boolean;
  membershipStatus: string;
  tenantStatus: string;
}

export interface Workspace {
  tenant: { id: string; slug: string; name: string; industry: string; plan: string; logo: string };
  user: { id: string; email: string; name: string; roleLabel: string };
  permissions: ReadonlySet<PermissionCode>;
}

/** Verified identity for this request (JWT signature checked by getClaims). */
export const getClaims = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims ?? null;
});

export async function requireClaims(nextPath = '/app') {
  const claims = await getClaims();
  if (!claims?.sub) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return claims;
}

/**
 * Sign-in assurance from the DATABASE (review B1): the verified JWT's aal, whether a verified
 * authenticator exists, and whether this tenant role requires one (D-07).
 */
export const getAssurance = cache(async (tenantId?: string) => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('my_assurance', tenantId ? { p_tenant_id: tenantId } : {});
  if (error) throw new Error(`my_assurance failed: ${error.code}`);
  const row = data?.[0];
  return {
    aal: row?.aal ?? null,
    hasVerifiedFactor: row?.has_verified_factor ?? false,
    setupRequired: row?.mfa_setup_required ?? false,
  };
});

/** Sends people with an authenticator through the second step before anything else (B1/B2). */
export async function requireMfaPassed(nextPath: string) {
  await requireClaims(nextPath);
  const { aal, hasVerifiedFactor } = await getAssurance();
  if (hasVerifiedFactor && aal !== 'aal2') redirect(`/login/mfa?next=${encodeURIComponent(nextPath)}`);
}

export const getMyWorkspaces = cache(async (): Promise<WorkspaceSummary[]> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('my_workspaces');
  if (error) throw new Error(`my_workspaces failed: ${error.code}`);
  return (data ?? []).map((w) => ({
    tenantId: w.tenant_id,
    slug: w.slug,
    name: w.name,
    industry: w.industry,
    plan: w.plan,
    canAccess: w.can_access,
    membershipStatus: w.membership_status,
    tenantStatus: w.tenant_status,
  }));
});

const PLAN_LABEL: Record<string, string> = { starter: 'Starter', growth: 'Growth', enterprise: 'Enterprise' };

function logoFor(name: string) {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[A-Za-z]/.test(w))
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || 'SO'
  );
}

/**
 * Resolves a workspace by slug under RLS: returns null when the caller is not an active member of an
 * active tenant (the tenant row is simply invisible to them). FR-003-06/07.
 */
export const getWorkspace = cache(async (slug: string): Promise<Workspace | null> => {
  const claims = await getClaims();
  if (!claims?.sub) return null;
  const supabase = await createSupabaseServerClient();

  const { data: tenant } = await supabase
    .from('tenants')
    .select('id, slug, name, industry, plan')
    .eq('slug', slug)
    .maybeSingle();
  if (!tenant) return null;

  const [{ data: codes }, { data: profile }, { data: membership }] = await Promise.all([
    supabase.rpc('my_permissions', { p_tenant_id: tenant.id }),
    supabase.from('profiles').select('first_name, last_name').eq('id', claims.sub).maybeSingle(),
    supabase
      .from('memberships')
      .select('id, membership_roles(roles(name))')
      .eq('tenant_id', tenant.id)
      .eq('user_id', claims.sub)
      .eq('status', 'active')
      .maybeSingle(),
  ]);
  if (!membership) return null;

  const roleNames = (membership.membership_roles ?? [])
    .map((mr) => (mr.roles as { name: string } | null)?.name)
    .filter((n): n is string => Boolean(n));
  const email = typeof claims.email === 'string' ? claims.email : '';
  const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || email;

  return {
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      industry: tenant.industry,
      plan: PLAN_LABEL[tenant.plan] ?? tenant.plan,
      logo: logoFor(tenant.name),
    },
    user: { id: claims.sub, email, name, roleLabel: roleNames.join(', ') || 'Member' },
    permissions: new Set((codes ?? []).filter(isPermissionCode)),
  };
});

/**
 * The single gate for every workspace page and Server Action (review B2): identity, membership, the
 * second sign-in step and mandatory MFA set-up. Layouts are skipped on client navigations, so pages
 * must call this themselves. The database enforces the same rules independently (RLS).
 */
export async function requireWorkspace(
  slug: string,
  path: string,
  opts: { allowMfaSetup?: boolean } = {},
): Promise<Workspace> {
  // Modules switched off for this deployment (pilot scope) do not exist for the workspace.
  if (isPathDisabled(path)) notFound();
  await requireClaims(path);
  const workspace = await getWorkspace(slug);
  if (!workspace) {
    const base = await getAssurance();
    if (base.hasVerifiedFactor && base.aal !== 'aal2')
      redirect(`/login/mfa?next=${encodeURIComponent(path)}`);
    const mine = (await getMyWorkspaces()).find((w) => w.slug === slug);
    if (mine && !mine.canAccess && mine.membershipStatus === 'active' && mine.tenantStatus === 'suspended')
      redirect(isModuleEnabled('billing') ? '/billing/' + slug : '/account/unavailable');
    if (mine && !mine.canAccess) redirect('/account/unavailable');
    notFound();
  }
  const gate = mfaGate({
    ...(await getAssurance(workspace.tenant.id)),
    onSecurityPage: Boolean(opts.allowMfaSetup),
  });
  if (gate === 'challenge') redirect(`/login/mfa?next=${encodeURIComponent(path)}`);
  if (gate === 'setup') {
    redirect(`/app/${slug}/profile?mfa=required&next=${encodeURIComponent(path)}`);
  }
  return workspace;
}
