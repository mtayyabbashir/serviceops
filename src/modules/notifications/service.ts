const modules = [
  'appointments',
  'payments',
  'workforce',
  'tasks',
  'inventory',
  'leads',
  'packages',
  'marketing',
  'analytics',
] as const;

export function notificationHref(tenant: string, module: string, resourceId: string) {
  if (!/^[a-z0-9-]{2,63}$/.test(tenant) || !(modules as readonly string[]).includes(module)) return null;
  const base = '/app/' + tenant + '/' + (module === 'workforce' ? 'roster' : module);
  // Detail URLs are only used for modules whose existing routes support these query parameters.
  if (/^[0-9a-f-]{36}$/i.test(resourceId)) {
    if (module === 'tasks') return base + '?task=' + resourceId;
    if (module === 'leads') return base + '?lead=' + resourceId;
  }
  return base;
}
