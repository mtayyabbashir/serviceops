-- FEAT-002: permission catalogue and system role templates (docs/PERMISSIONS.md §1–2).
-- Must stay identical to src/modules/access/permissions.ts (enforced by tests/unit/permission-catalogue.test.ts).

-- BEGIN PERMISSION CATALOGUE
insert into public.permissions (code, module, description, is_high_privilege, scope_kind) values
  ('appointment.view',          'appointments', 'View appointments',                                   false, 'branch'),
  ('appointment.view_own',      'appointments', 'View appointments assigned to me',                    false, 'branch'),
  ('appointment.create',        'appointments', 'Create appointments',                                 false, 'branch'),
  ('appointment.update',        'appointments', 'Edit and reschedule appointments',                    false, 'branch'),
  ('appointment.cancel',        'appointments', 'Cancel appointments',                                 false, 'branch'),
  ('appointment.status.update', 'appointments', 'Move appointments through check-in and service',      false, 'branch'),
  ('availability.view',         'appointments', 'Check slot availability',                             false, 'branch'),
  ('calendar.view',             'appointments', 'View the scheduling calendar',                        false, 'branch'),
  ('frontdesk.view',            'frontdesk',    'Use the front desk board',                            false, 'branch'),
  ('customer.search_minimal',   'customers',    'Search customers (name and masked phone only)',       false, 'tenant'),
  ('customer.view',             'customers',    'View customer records',                               false, 'tenant'),
  ('customer.create',           'customers',    'Create customers',                                    false, 'tenant'),
  ('customer.update',           'customers',    'Edit customers',                                      false, 'tenant'),
  ('customer.export',           'customers',    'Export customer data',                                true,  'tenant'),
  ('customer.delete',           'customers',    'Delete customers',                                    true,  'tenant'),
  ('payment.record',            'payments',     'Record payments',                                     false, 'branch'),
  ('payment.refund',            'payments',     'Issue refunds',                                       true,  'branch'),
  ('finance.view',              'payments',     'View invoices and payment history',                   false, 'branch'),
  ('finance.manage',            'payments',     'Manage financial records and adjustments',            true,  'tenant'),
  ('staff.view',                'workforce',    'View staff',                                          false, 'branch'),
  ('staff.manage',              'workforce',    'Manage staff records',                                false, 'branch'),
  ('roster.manage',             'workforce',    'Publish rosters and shifts',                          false, 'branch'),
  ('leave.request',             'workforce',    'Request leave for myself',                            false, 'branch'),
  ('leave.approve',             'workforce',    'Approve or reject leave',                             false, 'branch'),
  ('service.manage',            'catalog',      'Manage services and pricing',                         false, 'tenant'),
  ('resource.manage',           'catalog',      'Manage rooms and resources',                          false, 'branch'),
  ('branch.manage',             'settings',     'Create and edit branches',                            true,  'tenant'),
  ('settings.manage',           'settings',     'Manage business settings',                            true,  'tenant'),
  ('lead.manage',               'growth',       'Manage leads and enquiries',                          false, 'tenant'),
  ('inventory.manage',          'growth',       'Manage inventory and purchasing',                     false, 'branch'),
  ('package.manage',            'growth',       'Manage packages and memberships',                     false, 'tenant'),
  ('package.sell',              'growth',       'Sell packages to customers',                          false, 'branch'),
  ('messaging.manage',          'growth',       'Manage messaging templates and campaigns',            true,  'tenant'),
  ('workflow.manage',           'growth',       'Manage workflow automation',                          true,  'tenant'),
  ('analytics.view',            'growth',       'View reports and analytics',                          false, 'branch'),
  ('user.view',                 'access',       'View team members',                                   false, 'branch'),
  ('user.invite',               'access',       'Invite team members',                                 true,  'branch'),
  ('user.manage',               'access',       'Activate, deactivate and edit team members',          true,  'branch'),
  ('user.suspend',              'access',       'Suspend team members',                                true,  'branch'),
  ('role.view',                 'access',       'View roles and permissions',                          false, 'tenant'),
  ('role.manage',               'access',       'Create and edit custom roles',                        true,  'tenant'),
  ('role.assign',               'access',       'Assign roles to team members',                        true,  'branch'),
  ('audit.view',                'audit',        'View the activity and audit log',                     true,  'tenant'),
  ('task.view_own',             'tasks',        'View my tasks',                                       false, 'branch'),
  ('task.manage',               'tasks',        'Manage and assign tasks',                             false, 'branch');
-- END PERMISSION CATALOGUE

-- System roles (tenant_id null): global, read-only templates reproducing the prototype personas.
insert into public.roles (key, name, description, scope, view_mode) values
  ('business_admin',       'Business Admin',       'Manages the whole business: staff, operations, finance and settings', 'organization', 'full'),
  ('branch_manager',       'Branch Manager',       'Supervises one branch: bookings, team, front desk and finance',        'branch',       'full'),
  ('receptionist',         'Receptionist',         'Bookings, check-ins, customers, enquiries and checkout',                'branch',       'full'),
  ('service_provider',     'Service Provider',     'Own appointments, schedule and tasks',                                 'branch',       'full'),
  ('cashier',              'Cashier',              'Payments, refunds, invoices, package sales and stock',                 'branch',       'full'),
  ('mobile_booking_agent', 'Mobile Booking Agent', 'Mobile-first booking only; no management or finance access',           'branch',       'mobile');

-- Business Admin: every permission.
insert into public.role_permissions (role_id, permission_code)
select r.id, p.code from public.roles r cross join public.permissions p
 where r.tenant_id is null and r.key = 'business_admin';

-- Other system roles (PERMISSIONS.md §2, D-06 approved).
insert into public.role_permissions (role_id, permission_code)
select r.id, g.code
  from (values
    ('branch_manager', 'appointment.view'), ('branch_manager', 'appointment.create'), ('branch_manager', 'appointment.update'),
    ('branch_manager', 'appointment.cancel'), ('branch_manager', 'appointment.status.update'), ('branch_manager', 'availability.view'),
    ('branch_manager', 'calendar.view'), ('branch_manager', 'frontdesk.view'), ('branch_manager', 'customer.search_minimal'),
    ('branch_manager', 'customer.view'), ('branch_manager', 'customer.create'), ('branch_manager', 'customer.update'),
    ('branch_manager', 'customer.export'), ('branch_manager', 'payment.record'), ('branch_manager', 'payment.refund'),
    ('branch_manager', 'finance.view'), ('branch_manager', 'staff.view'), ('branch_manager', 'staff.manage'),
    ('branch_manager', 'roster.manage'), ('branch_manager', 'leave.request'), ('branch_manager', 'leave.approve'),
    ('branch_manager', 'service.manage'), ('branch_manager', 'resource.manage'), ('branch_manager', 'lead.manage'),
    ('branch_manager', 'inventory.manage'), ('branch_manager', 'package.manage'), ('branch_manager', 'package.sell'),
    ('branch_manager', 'messaging.manage'), ('branch_manager', 'analytics.view'), ('branch_manager', 'user.view'),
    ('branch_manager', 'user.invite'), ('branch_manager', 'user.manage'), ('branch_manager', 'user.suspend'),
    ('branch_manager', 'role.view'), ('branch_manager', 'role.assign'), ('branch_manager', 'task.manage'),
    ('branch_manager', 'task.view_own'),

    ('receptionist', 'appointment.view'), ('receptionist', 'appointment.create'), ('receptionist', 'appointment.update'),
    ('receptionist', 'appointment.cancel'), ('receptionist', 'appointment.status.update'), ('receptionist', 'availability.view'),
    ('receptionist', 'calendar.view'), ('receptionist', 'frontdesk.view'), ('receptionist', 'customer.search_minimal'),
    ('receptionist', 'customer.view'), ('receptionist', 'customer.create'), ('receptionist', 'customer.update'),
    ('receptionist', 'payment.record'), ('receptionist', 'leave.request'), ('receptionist', 'lead.manage'),
    ('receptionist', 'package.sell'), ('receptionist', 'task.view_own'),

    -- Own-appointment updates and status changes are enforced by assignee checks in FEAT-014/015,
    -- so the broad appointment.update / status.update codes are deliberately not granted here.
    ('service_provider', 'appointment.view_own'), ('service_provider', 'appointment.create'),
    ('service_provider', 'availability.view'), ('service_provider', 'calendar.view'),
    ('service_provider', 'customer.search_minimal'), ('service_provider', 'leave.request'),
    ('service_provider', 'task.view_own'),

    ('cashier', 'appointment.view'), ('cashier', 'frontdesk.view'), ('cashier', 'customer.search_minimal'),
    ('cashier', 'customer.view'), ('cashier', 'payment.record'), ('cashier', 'payment.refund'),
    ('cashier', 'finance.view'), ('cashier', 'package.sell'), ('cashier', 'inventory.manage'),
    ('cashier', 'leave.request'), ('cashier', 'task.view_own'),

    ('mobile_booking_agent', 'appointment.view'), ('mobile_booking_agent', 'appointment.create'),
    ('mobile_booking_agent', 'availability.view'), ('mobile_booking_agent', 'customer.search_minimal'),
    ('mobile_booking_agent', 'customer.create'), ('mobile_booking_agent', 'leave.request')
  ) as g(role_key, code)
  join public.roles r on r.tenant_id is null and r.key = g.role_key;

-- Protect system roles and their grants (BR-RL-04). There is deliberately no bypass setting (any
-- session can set custom GUCs). A future migration that must change a system role runs, as the table
-- owner: `alter table public.roles disable trigger roles_protect_system; ...; enable trigger ...`.
create function private.protect_system_roles() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (tg_op <> 'INSERT' and old.tenant_id is null) or (tg_op <> 'DELETE' and new.tenant_id is null) then
    raise exception 'system roles are read-only' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create function private.protect_system_role_permissions() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_role uuid := case when tg_op = 'DELETE' then old.role_id else new.role_id end;
begin
  if exists (select 1 from public.roles r where r.id = v_role and r.tenant_id is null)
     or (tg_op = 'UPDATE' and exists (select 1 from public.roles r where r.id = old.role_id and r.tenant_id is null)) then
    raise exception 'system role permissions are read-only' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger roles_protect_system before insert or update or delete on public.roles
  for each row execute function private.protect_system_roles();
create trigger role_permissions_protect_system before insert or update or delete on public.role_permissions
  for each row execute function private.protect_system_role_permissions();
