/** Synthetic staging-only identities. Never use these addresses for real people. */
export const DEMO_ROSTER = [
  { key: 'elmwood-owner', email: 'demo.owner@elmwood.test', first: 'Demo', last: 'Owner',
    tenant: 'elmwood-dental', role: 'business_admin', branch: null },
  { key: 'elmwood-manager', email: 'demo.manager@elmwood.test', first: 'Demo', last: 'Manager',
    tenant: 'elmwood-dental', role: 'branch_manager', branch: 'Gulberg' },
  { key: 'elmwood-reception', email: 'demo.reception@elmwood.test', first: 'Demo', last: 'Reception',
    tenant: 'elmwood-dental', role: 'receptionist', branch: 'DHA Phase 5' },
  { key: 'elmwood-cashier', email: 'demo.cashier@elmwood.test', first: 'Demo', last: 'Cashier',
    tenant: 'elmwood-dental', role: 'cashier', branch: 'DHA Phase 5' },
  { key: 'elmwood-provider', email: 'demo.provider@elmwood.test', first: 'Demo', last: 'Provider',
    tenant: 'elmwood-dental', role: 'service_provider', branch: 'DHA Phase 5' },
  { key: 'elmwood-mobile', email: 'demo.mobile@elmwood.test', first: 'Demo', last: 'Mobile Agent',
    tenant: 'elmwood-dental', role: 'mobile_booking_agent', branch: 'DHA Phase 5' },
  { key: 'aura-owner', email: 'demo.owner@aura.test', first: 'Demo', last: 'Owner',
    tenant: 'aura-skin', role: 'business_admin', branch: null },
  { key: 'aura-reception', email: 'demo.reception@aura.test', first: 'Demo', last: 'Reception',
    tenant: 'aura-skin', role: 'receptionist', branch: 'Johar Town' },
  { key: 'momentum-owner', email: 'demo.owner@momentum.test', first: 'Demo', last: 'Owner',
    tenant: 'momentum-physio', role: 'business_admin', branch: null },
] as const;
export type DemoKey = (typeof DEMO_ROSTER)[number]['key'];
