import { createSupabaseServerClient } from '@/lib/supabase/server';
import { accessSchema } from '@/modules/support/schema';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasPlatformGrant } from '@/modules/platform/context';
import { getMyWorkspaces, requireMfaPassed } from '@/modules/tenancy/context';
import { isModuleEnabled } from '@/modules/access/modules';

/** FR-003-05: landing after sign-in. The remembered slug is a hint only; access is re-checked. */
export default async function AppLanding() {
  await requireMfaPassed('/app');
  const workspaces = await getMyWorkspaces();
  const accessible = workspaces.filter((w) => w.canAccess);
  const platform = await hasPlatformGrant();
  // FR-008-02: platform admins without a business land in the console; with one, they choose.
  if (accessible.length === 0 && !platform) {
    const db = await createSupabaseServerClient();
    const support = accessSchema.safeParse((await db.rpc('support_access')).data);
    if (support.success && support.data.agent && isModuleEnabled('support')) redirect('/support-desk');
  }
  if (accessible.length === 0)
    redirect(
      platform
        ? '/platform'
        : workspaces.some((w) => w.membershipStatus === 'active' && w.tenantStatus === 'suspended')
          ? isModuleEnabled('billing')
            ? '/billing'
            : '/account/unavailable'
          : '/account/unavailable',
    );
  if (platform) redirect('/select-organization');
  const last = (await cookies()).get('so_last_ws')?.value;
  const remembered = accessible.find((w) => w.slug === last);
  if (remembered) redirect(`/app/${remembered.slug}`);
  if (accessible.length === 1) redirect(`/app/${accessible[0]!.slug}`);
  redirect('/select-organization');
}
