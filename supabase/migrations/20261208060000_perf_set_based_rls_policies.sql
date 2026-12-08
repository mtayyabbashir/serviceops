-- Performance (load check 2026-12-08): 30 RLS policies called private.has_permission(tenant_id, ...) or
-- private.has_branch_permission(tenant_id, branch_id, ...) once per row. Each call re-runs the
-- permission query (memberships, roles, MFA and session checks), about 2.5 ms, so a tenant with 144k
-- appointments took 12 s to count one week of bookings on the dashboard and 1.1 s to list it.
--
-- The same checks are now written against the permitted sets, which do not depend on the row, so
-- PostgreSQL evaluates each set once per query (hashed subplan):
--   has_permission(t, p)            -> t in (select private.tenant_ids_with_permission(p))
--   has_branch_permission(t, b, p)  -> (t, b) in (select * from private.tenant_branch_ids_with_permission(p))
-- Semantics are unchanged: has_branch_permission required the branch to be permitted AND to belong to
-- the tenant, which is exactly membership of the (tenant, branch) pair. A null branch matched nothing
-- before (false) and matches nothing now (null), and no rewritten call is negated, so both deny alike.
-- notification_read is left as is: its permission code is a column, and it is already limited to the
-- recipient's own rows. Policy roles (TO ...) are unchanged by ALTER POLICY.

create function private.tenant_branch_ids_with_permission(perm text)
returns table (tenant_id uuid, branch_id uuid)
language sql stable security definer set search_path = '' as $$
  select b.tenant_id, b.id
    from public.branches b
   where b.id in (select private.branch_ids_with_permission(perm));
$$;
comment on function private.tenant_branch_ids_with_permission(text) is
  'The caller''s permitted (tenant, branch) pairs for one permission; set form of has_branch_permission for RLS. Security definer like branch_ids_with_permission: reads membership tables the caller cannot select.';
revoke all on function private.tenant_branch_ids_with_permission(text) from public, anon;
grant execute on function private.tenant_branch_ids_with_permission(text) to authenticated, service_role;

alter policy appointments_read on public.appointments
  using ((((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('appointment.view'::text))) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('frontdesk.view'::text))) OR ((tenant_id in (select private.tenant_ids_with_permission('appointment.view_own'::text))) AND (staff_id IN ( SELECT private.my_staff_ids() AS my_staff_ids)))));

alter policy campaign_read on public.campaign_consents
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy campaign_read on public.campaign_templates
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy campaign_read on public.campaigns
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy cash_reconciliations_read on public.cash_reconciliations
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'::text)))));

alter policy crm_read on public.crm_activities
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('lead.manage'::text)))));

alter policy crm_read on public.crm_followups
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('lead.manage'::text)))));

alter policy crm_read on public.crm_leads
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('lead.manage'::text)))));

alter policy crm_read on public.crm_stages
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('lead.manage'::text)))));

alter policy industry_checks_read on public.industry_appointment_checks
  using ((private.mfa_satisfied() AND (((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('appointment.view'::text))) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('appointment.status.update'::text))))));

alter policy industry_rules_read on public.industry_service_rules
  using ((private.mfa_satisfied() AND ((tenant_id in (select private.tenant_ids_with_permission('settings.manage'::text))) OR (tenant_id in (select private.tenant_ids_with_permission('service.manage'::text))))));

alter policy industry_settings_read on public.industry_settings
  using ((private.mfa_satisfied() AND ((tenant_id in (select private.tenant_ids_with_permission('settings.manage'::text))) OR (tenant_id in (select private.tenant_ids_with_permission('appointment.view'::text))) OR (tenant_id in (select private.tenant_ids_with_permission('appointment.status.update'::text))) OR (tenant_id in (select private.tenant_ids_with_permission('appointment.create'::text))))));

alter policy inventory_read on public.inventory_items
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('inventory.manage'::text)))));

alter policy inventory_read on public.inventory_movements
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('inventory.manage'::text)))));

alter policy inventory_read on public.inventory_orders
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('inventory.manage'::text)))));

alter policy inventory_read on public.inventory_suppliers
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('inventory.manage'::text)))));

alter policy invoices_read on public.invoices
  using ((((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('payment.record'::text))) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'::text)))));

alter policy package_plans_read on public.package_plans
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id in (select private.tenant_ids_with_permission('package.manage'::text))) OR (tenant_id in (select private.tenant_ids_with_permission('package.sell'::text))))));

alter policy package_read on public.package_purchases
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id IN ( SELECT private.org_tenant_ids_with_permission('package.manage'::text) AS org_tenant_ids_with_permission)) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('package.sell'::text))))));

alter policy package_read on public.package_refunds
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id IN ( SELECT private.org_tenant_ids_with_permission('package.manage'::text) AS org_tenant_ids_with_permission)) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('package.sell'::text))))));

alter policy package_read on public.package_uses
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND ((tenant_id IN ( SELECT private.org_tenant_ids_with_permission('package.manage'::text) AS org_tenant_ids_with_permission)) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('package.sell'::text))))));

alter policy payment_refunds_read on public.payment_refunds
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = payment_refunds.invoice_id) AND (i.tenant_id = payment_refunds.tenant_id) AND ((i.tenant_id, i.branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'::text))))))));

alter policy portal_checkout_staff on public.portal_checkout_requests
  using ((private.mfa_satisfied() AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('payment.record'::text))) AND ((kind = 'invoice'::text) OR ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('package.sell'::text))))));

alter policy portal_links_staff on public.portal_link_requests
  using ((private.mfa_satisfied() AND (tenant_id in (select private.tenant_ids_with_permission('customer.update'::text)))));

alter policy portal_settings_staff on public.portal_settings
  using ((private.mfa_satisfied() AND (tenant_id in (select private.tenant_ids_with_permission('customer.update'::text)))));

alter policy own_schedules on public.report_schedules
  using (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('analytics.view'::text)))));

alter policy whatsapp_read on public.whatsapp_consents
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy whatsapp_read on public.whatsapp_messages
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy whatsapp_read on public.whatsapp_settings
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (tenant_id in (select private.tenant_ids_with_permission('messaging.manage'::text)))));

alter policy task_read on public.work_tasks
  using ((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('task.manage'::text))) OR ((assignee_id = ( SELECT auth.uid() AS uid)) AND ((tenant_id, branch_id) in (select * from private.tenant_branch_ids_with_permission('task.view_own'::text)))))));
