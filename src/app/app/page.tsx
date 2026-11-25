import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getMyWorkspaces, requireMfaPassed } from '@/modules/tenancy/context';

/** FR-003-05: landing after sign-in. The remembered slug is a hint only; access is re-checked. */
export default async function AppLanding() {
  await requireMfaPassed('/app');
  const accessible = (await getMyWorkspaces()).filter((w) => w.canAccess);
  if (accessible.length === 0) redirect('/account/unavailable');
  const last = (await cookies()).get('so_last_ws')?.value;
  const remembered = accessible.find((w) => w.slug === last);
  if (remembered) redirect(`/app/${remembered.slug}`);
  if (accessible.length === 1) redirect(`/app/${accessible[0]!.slug}`);
  redirect('/select-organization');
}
