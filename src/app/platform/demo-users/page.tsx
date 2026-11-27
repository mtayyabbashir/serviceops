import type { Metadata } from 'next';
import { DemoAccountsManager } from '@/components/platform/DemoAccountsManager';
import { demoUsersEnabled } from '@/modules/platform/demo-availability';
import { requirePlatformAdmin } from '@/modules/platform/context';

export const metadata: Metadata = { title: 'Staging test users' };

export default async function DemoUsersPage() {
  await requirePlatformAdmin('/platform/demo-users');
  return <DemoAccountsManager enabled={demoUsersEnabled()} />;
}
