/**
 * Product modules that can be switched off per deployment (pilot scope, ROADMAP D-15).
 *
 * `SERVICEOPS_MODULES` selects what is on:
 *   - `all`: every module.
 *   - `pilot`: the pilot core only; every module listed in OPTIONAL_MODULES is off.
 *   - a comma-separated list of optional module keys to enable on top of the pilot core,
 *     e.g. `notifications,portal`.
 * Unset: `pilot` on Vercel deployments (VERCEL_ENV is set), `all` locally and in CI.
 *
 * Switching a module off hides it from navigation and returns 404 for its pages, server-action
 * posts and API routes (proxy), and refuses `requireWorkspace` for its paths (server actions that
 * are invoked from another page). Authorization (RLS and permission checks) is unchanged: this
 * limits product scope, it is not a security boundary.
 */
export const OPTIONAL_MODULES = {
  notifications: { workspace: ['notifications'], paths: [] },
  checklists: { workspace: ['appointment-checklist', 'verticals'], paths: [] },
  crm: { workspace: ['leads'], paths: [] },
  tasks: { workspace: ['tasks'], paths: [] },
  inventory: { workspace: ['inventory'], paths: [] },
  messaging: {
    workspace: ['marketing', 'campaigns'],
    paths: ['/api/campaigns', '/api/jobs/whatsapp', '/api/webhooks/whatsapp'],
  },
  portal: { workspace: ['portal'], paths: ['/portal'] },
  workflows: { workspace: ['workflows'], paths: [] },
  data: { workspace: ['data-management'], paths: [] },
  integrations: { workspace: ['integrations'], paths: ['/api/v1', '/api/jobs/integrations'] },
  billing: { workspace: ['subscription'], paths: ['/billing', '/platform/plans'] },
  support: { workspace: ['support'], paths: ['/helpdesk', '/support-desk', '/platform/support'] },
} as const satisfies Record<string, { workspace: readonly string[]; paths: readonly string[] }>;

export type OptionalModule = keyof typeof OPTIONAL_MODULES;
export type EnabledModules = 'all' | ReadonlySet<OptionalModule>;

const MODULE_KEYS = Object.keys(OPTIONAL_MODULES) as OptionalModule[];

export function parseEnabledModules(value: string | undefined, onVercel: boolean): EnabledModules {
  const raw = (value ?? '').trim().toLowerCase();
  if (raw === 'all' || (raw === '' && !onVercel)) return 'all';
  if (raw === 'pilot' || raw === '') return new Set();
  const keys = raw.split(',').map((k) => k.trim());
  const unknown = keys.filter((k) => !(MODULE_KEYS as string[]).includes(k));
  if (unknown.length) throw new Error(`SERVICEOPS_MODULES: unknown module(s) ${unknown.join(', ')}`);
  return new Set(keys as OptionalModule[]);
}

let cached: EnabledModules | undefined;
export function enabledModules(): EnabledModules {
  cached ??= parseEnabledModules(process.env.SERVICEOPS_MODULES, Boolean(process.env.VERCEL_ENV));
  return cached;
}

export function isModuleEnabled(key: OptionalModule, enabled: EnabledModules = enabledModules()): boolean {
  return enabled === 'all' || enabled.has(key);
}

/** The optional module that owns a workspace route segment (`/app/[tenant]/<segment>`), if any. */
export function moduleForWorkspaceSegment(segment: string): OptionalModule | undefined {
  return MODULE_KEYS.find((k) => (OPTIONAL_MODULES[k].workspace as readonly string[]).includes(segment));
}

function underPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** True when a request path belongs to a module that is switched off. */
export function isPathDisabled(pathname: string, enabled: EnabledModules = enabledModules()): boolean {
  if (enabled === 'all') return false;
  const segment = /^\/app\/[^/]+\/([^/?#]+)/.exec(pathname)?.[1];
  if (segment) {
    const key = moduleForWorkspaceSegment(segment);
    if (key && !enabled.has(key)) return true;
  }
  return MODULE_KEYS.some(
    (k) => !enabled.has(k) && OPTIONAL_MODULES[k].paths.some((p) => underPrefix(pathname, p)),
  );
}
