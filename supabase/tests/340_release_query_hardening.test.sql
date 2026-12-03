-- The original support/industry behavior, RLS and privilege tests remain mandatory.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
select has_index('public','appointments','appointments_tenant_staff_start_idx','staff history index');
select has_index('public','appointments','appointments_tenant_service_idx','service history index');
select has_index('public','inventory_movements','inventory_movements_item_history_idx','item ledger index');
select has_index('public','inventory_movements','inventory_movements_order_idx','receipt history index');
select has_index('public','campaign_recipients','campaign_recipients_tenant_campaign_idx','campaign stats index');
select has_index('public','campaign_recipients','campaign_recipients_message_idx','delivery link index');
select has_index('public','integration_deliveries','integration_deliveries_tenant_hook_idx','integration history index');
select has_index('public','payment_records','payment_records_tenant_created_idx','payment reporting index');
select has_index('public','payment_refunds','payment_refunds_tenant_created_idx','refund reporting index');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='industry_packs'
  and policyname='industry_pack_read' and roles=array['authenticated']::name[] and cmd='SELECT'
  and qual ilike '%select auth.uid()%' and qual ilike '%select private.mfa_satisfied()%'),
  'industry pack read preserves authenticated identity and MFA');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='support_agents'
  and policyname='support_agents_read' and roles=array['authenticated']::name[] and cmd='SELECT'
  and qual ilike '%select private.support_admin()%' and qual ilike '%select private.support_agent()%'
  and qual ilike '%select auth.uid()%'),
  'support agent reads preserve admin/own-agent identity checks');
select ok(not has_table_privilege('anon','public.industry_packs','select'),'anonymous pack access stays denied');
select ok(not has_table_privilege('anon','public.support_agents','select'),'anonymous agent access stays denied');
select * from finish();
rollback;
