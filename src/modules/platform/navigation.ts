import type { NavGroup } from '@/modules/access/navigation';

/**
 * Platform console navigation, ported from the prototype's NAV.platform_admin (same groups, order, labels
 * and icons). Every entry requires an aal2 platform grant; `anyOf` is unused here. "Product blueprint" was
 * a prototype-only document viewer and is not carried over.
 */
export const PLATFORM_NAVIGATION: readonly NavGroup[] = [
  {
    label: 'PLATFORM',
    items: [
      {
        id: '',
        label: 'Platform overview',
        title: 'Platform overview',
        icon: 'dashboard',
        anyOf: [],
        wave: 1,
      },
      {
        id: 'tenants',
        label: 'Business directory',
        title: 'Business directory',
        icon: 'building',
        anyOf: [],
        wave: 1,
      },
      {
        id: 'demo-users',
        label: 'Staging test users',
        title: 'Staging test users',
        icon: 'users',
        anyOf: [],
        wave: 1,
      },
      {
        id: 'plans',
        label: 'Subscriptions & plans',
        title: 'Subscriptions & plans',
        icon: 'dollar',
        anyOf: [],
        wave: 4,
      },
      { id: 'support', label: 'Support desk', title: 'Support desk', icon: 'help', anyOf: [], wave: 4 },
      {
        id: 'platform_analytics',
        label: 'Platform analytics',
        title: 'Platform analytics',
        icon: 'chart',
        anyOf: [],
        wave: 3,
      },
    ],
  },
  {
    label: 'CONTROL CENTER',
    items: [
      {
        id: 'audit',
        label: 'Activity & audit',
        title: 'Activity & audit',
        icon: 'shield',
        anyOf: [],
        wave: 1,
      },
    ],
  },
];

export const PLATFORM_PAGE_TITLES: Record<string, string> = {
  ...Object.fromEntries(PLATFORM_NAVIGATION.flatMap((g) => g.items.map((i) => [i.id, i.title]))),
  security: 'Two-step verification',
};
