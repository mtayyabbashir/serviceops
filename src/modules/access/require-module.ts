import 'server-only';
import { notFound } from 'next/navigation';
import { isModuleEnabled, type OptionalModule } from './modules';

/**
 * For server actions and pages outside a workspace (portal, support, billing): a module that is
 * switched off for this deployment (D-15) does not exist. Workspace code is covered by requireWorkspace.
 */
export function requireModule(key: OptionalModule): void {
  if (!isModuleEnabled(key)) notFound();
}
