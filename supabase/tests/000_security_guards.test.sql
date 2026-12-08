-- Security guard rails that apply to every migration (docs/DATABASE.md §5, AGENTS.md).
-- Each guard is a detection query (temporary view). For each one we first prove it CAN fail by
-- creating a violating object inside a savepoint (negative control), then assert the real schema
-- has no violations. Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- Detection queries --------------------------------------------------------------------------
create temporary view guard_tables_without_rls as
  select c.relname::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;

create temporary view guard_unsafe_views as
  select c.relname::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and (c.relkind = 'm'  -- materialized views bypass RLS: not allowed in public
          or (c.relkind = 'v' and not exists (
                select 1 from unnest(coalesce(c.reloptions, '{}')) o
                 where lower(o) in ('security_invoker=true', 'security_invoker=on', 'security_invoker=1', 'security_invoker=yes'))));

create temporary view guard_definer_without_empty_search_path as
  select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef
     and not ('search_path=""' = any (coalesce(p.proconfig, '{}')));

create temporary view guard_anon_access as
  select 'table ' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
     and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
          or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))
  union all
  select 'function ' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute');

-- Negative controls: each guard detects a violation -------------------------------------------
savepoint probes;
create table public.guard_probe_t (id int);
create view public.guard_probe_v as select 1 as x;
create materialized view public.guard_probe_m as select 1 as x;
create function public.guard_probe_f() returns int language sql security definer set search_path = public as 'select 1';
grant select on public.guard_probe_t to anon;

select ok(exists (select 1 from guard_tables_without_rls where name = 'guard_probe_t'), 'control: table without RLS is detected');
select ok(exists (select 1 from guard_unsafe_views where name = 'guard_probe_v'), 'control: view without security_invoker is detected');
select ok(exists (select 1 from guard_unsafe_views where name = 'guard_probe_m'), 'control: materialized view in public is detected');
select ok(exists (select 1 from guard_definer_without_empty_search_path where name = 'public.guard_probe_f'), 'control: definer function with non-empty search_path is detected');
select ok(exists (select 1 from guard_anon_access where name = 'table guard_probe_t'), 'control: explicit anon table grant is detected');
rollback to savepoint probes;

-- Baseline migration behaviour: new objects get no anon access by default ---------------------
savepoint defaults;
create table public.guard_default_t (id int);
create function public.guard_default_f() returns int language sql as 'select 1';
create view public.guard_ok_v with (security_invoker = on) as select 1 as x;
select ok(not has_table_privilege('anon', 'public.guard_default_t', 'select'), 'default: anon cannot select a new table');
select ok(not has_function_privilege('anon', 'public.guard_default_f()', 'execute'), 'default: anon cannot execute a new function');
select ok(not has_function_privilege('authenticated', 'public.guard_default_f()', 'execute'), 'default: functions need an explicit grant even for authenticated');
select ok(not exists (select 1 from guard_unsafe_views where name = 'guard_ok_v'), 'control: security_invoker = on is accepted');
rollback to savepoint defaults;

-- The real schema ----------------------------------------------------------------------------
select is((select array_agg(name order by name) from guard_tables_without_rls), null::text[], 'every table in public has RLS enabled');
select is((select array_agg(name order by name) from guard_unsafe_views), null::text[], 'every view in public is security_invoker, and there are no materialized views');
select is((select array_agg(name order by name) from guard_definer_without_empty_search_path), null::text[], 'every SECURITY DEFINER function in public/private sets search_path = empty');
select is((select array_agg(name order by name) from guard_anon_access where name <> 'function portal_business'), null::text[], 'anon has no table or function access in public/private (exceptions need a reviewed migration and a change here)');

-- Every public function that signed-in users can execute is an API endpoint (POST /rest/v1/rpc/...).
-- New RPCs must be added here deliberately, after review (FEAT-004+ will add entries).
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
      and p.proname not in (select unnest(array[
        'my_assurance', 'my_permissions', 'my_workspaces',  -- FEAT-003, reviewed: answer only about auth.uid()
        'my_grantable_permissions', 'role_assignment_counts', 'save_custom_role', 'set_custom_role_status',  -- FEAT-004, reviewed: role.view / role.manage checked inside
        'audit_events_search',  -- FEAT-009, reviewed: SECURITY INVOKER, RLS on audit_events decides
        'search_customers', 'create_customer', 'update_customer', 'set_customer_status', 'anonymise_customer', 'export_customers',
        'audit_actor_names', 'export_audit_events',  -- FEAT-009, reviewed: audit.view checked inside (definer)
        'audit_customer_actor_names',  -- UI audit 2026-12-08: audit.view inside, given ids only, name only with customer.view
        'my_platform_access', 'platform_tenant_directory', 'platform_update_tenant',  -- FEAT-008, reviewed: aal2 platform grant checked inside
        'my_catalog_access', 'save_service', 'remove_service', 'save_resource', 'remove_resource',  -- FEAT-011, reviewed: service.manage / resource.manage with branch scope checked inside
        'update_business_settings', 'save_branch', 'my_branch_scope',  -- FEAT-010, reviewed: settings.manage / branch.manage (business-wide) checked inside; my_branch_scope answers only about auth.uid()
        'create_invitation', 'invitable_roles', 'list_invitations', 'resend_invitation', 'revoke_invitation',  -- FEAT-006, reviewed: user.invite / user.view + delegation checked inside
        'assignable_roles', 'change_member_roles', 'member_directory',  -- FEAT-005, reviewed: role.assign + FEAT-006 delegation rules, user.view + visible memberships checked inside
        'save_staff_profile', 'save_staff_week', 'save_roster_exception', 'delete_roster_exception',  -- FEAT-012, reviewed: staff.manage / roster.manage with branch scope checked inside
        'create_appointment', 'change_appointment_status', 'reschedule_appointment', 'booking_availability',  -- FEAT-014 in security review: booking and state-change RPCs
        -- Explicit feature RPC candidates; independent review remains a release gate.
        'change_member_status', 'record_payment_refund', 'close_cash_day', 'finance_summary',
        'inventory_command', 'package_command', 'package_summary',
        'crm_command', 'crm_summary', 'crm_assignees', 'crm_performance',
        'task_command', 'task_assignees', 'task_summary', 'analytics_report', 'report_schedule_command',
        'whatsapp_command', 'notification_command', 'notification_refresh', 'notification_unread', -- invoker: recipient auth.uid() and RLS
        'campaign_command', 'campaign_preview', 'campaign_stats', 'campaign_page_stats',
        'portal_admin', 'portal_business', 'portal_catalog', 'portal_command', 'portal_dashboard', 'portal_register', 'portal_slots',
        'portal_checkout_catalog', 'portal_checkout_submit', 'portal_checkout_review', 'portal_checkout_cancel', 'portal_phone_status',
        'workflow_assignees', 'workflow_command', 'workflow_process_tenant',
        'saas_admin_command', 'saas_owner_view', 'saas_platform_summary', 'saas_request_change',
        'integration_command', 'integration_key_list',
        'support_access', 'support_business', 'support_command', 'support_summary', 'support_ticket_labels',
        'industry_command', 'data_import_preview', 'data_import_commit', 'data_retention_save', 'data_retention_preview', 'data_platform_metrics',
        'record_appointment_payment',  -- FEAT-016 in security review: idempotent payment recording
        'platform_onboard_business', 'platform_assign_demo_user',  -- FEAT-018 AAL2 platform admin, restricted owner-invite and synthetic user roles; disabled by default
        'request_leave', 'decide_leave', 'cancel_leave'  -- FEAT-012, reviewed: own profile + leave.request, or leave.approve over every branch of the person; never own leave
      ]::text[]))),
  null::text[],
  'no public function is executable by authenticated users unless listed as a reviewed RPC'
);

select * from finish();
rollback;
