import type { Metadata } from 'next';
import { TenantDirectory } from '@/components/platform/TenantDirectory';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { loadDirectory } from '@/modules/platform/directory';

export const metadata: Metadata = { title: 'Business directory' };

/** Prototype `tenantsPage()` with real data (FR-008-05/06). */
export default async function TenantsPage() {
  await requirePlatformAdmin('/platform/tenants');
  return <TenantDirectory rows={await loadDirectory()} />;
}
