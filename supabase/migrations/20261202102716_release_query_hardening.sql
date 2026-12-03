-- Forward-only release performance hardening. The two STABLE, row-independent identity checks
-- become initplans; the exact roles, predicates and tenant/MFA boundaries are unchanged.
alter policy industry_pack_read on public.industry_packs
  using ((select auth.uid()) is not null and (select private.mfa_satisfied()));
alter policy support_agents_read on public.support_agents
  using ((select private.support_admin()) or ((select private.support_agent()) and user_id = (select auth.uid())));

-- Focused indexes for tenant-scoped history, joins and foreign-key checks in hot workflows.
-- Existing unique, partial and exclusion indexes remain untouched. No application grants change.
create index appointments_tenant_staff_start_idx
  on public.appointments (tenant_id, staff_id, starts_at);
create index appointments_tenant_service_idx
  on public.appointments (tenant_id, service_id);
create index inventory_movements_item_history_idx
  on public.inventory_movements (tenant_id, branch_id, item_id, created_at desc);
create index inventory_movements_order_idx
  on public.inventory_movements (tenant_id, branch_id, order_id);
create index campaign_recipients_tenant_campaign_idx
  on public.campaign_recipients (tenant_id, campaign_id);
create index campaign_recipients_message_idx
  on public.campaign_recipients (message_id);
create index integration_deliveries_tenant_hook_idx
  on public.integration_deliveries (tenant_id, hook_id);
create index payment_records_tenant_created_idx
  on public.payment_records (tenant_id, created_at);
create index payment_refunds_tenant_created_idx
  on public.payment_refunds (tenant_id, created_at);
