create or replace function private.workflow_enqueue() returns trigger language plpgsql security definer set search_path='' as $$
declare rid uuid; b uuid; v text:=''; valid boolean:=false; r public.workflow_rules%rowtype; job uuid;
begin
 if new.tenant_id is null or new.outcome<>'success' or new.resource_id is null or new.resource_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or private.workflow_source_permission(new.action) is null then return new; end if;
 if not exists(select 1 from public.workflow_rules where tenant_id=new.tenant_id and trigger_event=new.action and enabled and not archived) then return new; end if;
 rid:=new.resource_id::uuid;
 if new.action in ('appointment.created','appointment.status_changed') then select branch_id,status,true into b,v,valid from public.appointments where tenant_id=new.tenant_id and id=rid;
 elsif new.action='payment.recorded' then select i.branch_id,r.method,true into b,v,valid from public.payment_records r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id where r.tenant_id=new.tenant_id and r.id=rid;
 elsif new.action='customer.created' then select null::uuid,segment,true into b,v,valid from public.customers where tenant_id=new.tenant_id and id=rid;
 elsif new.action in ('leave.requested','leave.approved','leave.rejected') then select null::uuid,status,true into b,v,valid from public.leave_requests where tenant_id=new.tenant_id and id=rid;
 elsif new.action='lead.changed' and to_regclass('public.crm_leads') is not null then execute 'select branch_id,status,true from public.crm_leads where tenant_id=$1 and id=$2' into b,v,valid using new.tenant_id,rid;
 elsif new.action='package.changed' and to_regclass('public.package_purchases') is not null then execute 'select branch_id,status,true from public.package_purchases where tenant_id=$1 and id=$2' into b,v,valid using new.tenant_id,rid;
 elsif new.action='inventory.changed' and to_regclass('public.inventory_items') is not null then execute 'select branch_id,case when on_hand<=reorder_level then ''low_stock'' else ''in_stock'' end,true from public.inventory_items where tenant_id=$1 and id=$2 and active' into b,v,valid using new.tenant_id,rid;
 end if;
 if new.action='inventory.changed' and valid is distinct from true and to_regclass('public.inventory_movements') is not null then
 execute 'select i.branch_id,case when i.on_hand<=i.reorder_level then ''low_stock'' else ''in_stock'' end,true from public.inventory_movements m join public.inventory_items i on i.tenant_id=m.tenant_id and i.branch_id=m.branch_id and i.id=m.item_id where m.tenant_id=$1 and m.id=$2 and i.active' into b,v,valid using new.tenant_id,rid;
 end if;
 if new.action='inventory.changed' and valid is distinct from true and to_regclass('public.inventory_orders') is not null then
 execute 'select i.branch_id,case when i.on_hand<=i.reorder_level then ''low_stock'' else ''in_stock'' end,true from public.inventory_orders o join public.inventory_items i on i.tenant_id=o.tenant_id and i.branch_id=o.branch_id and i.id=o.item_id where o.tenant_id=$1 and o.id=$2 and i.active' into b,v,valid using new.tenant_id,rid;
 end if;
 if valid is distinct from true then return new; end if;
 for r in select * from public.workflow_rules where tenant_id=new.tenant_id and trigger_event=new.action and enabled and not archived and (branch_id is null or b is null or branch_id=b) and (event_value='' or event_value=v) order by id limit 20 loop
  if not private.workflow_actor(r.tenant_id,r.updated_by,'workflow.manage',null) or not private.workflow_actor(r.tenant_id,r.updated_by,private.workflow_source_permission(new.action),b) then continue; end if;
  insert into public.workflow_runs(tenant_id,rule_id,rule_version,audit_id,trigger_event,resource_id,branch_id,event_value,rule_snapshot,status,scheduled_at)
  values(r.tenant_id,r.id,r.version,new.id,new.action,rid,coalesce(b,r.branch_id),v,jsonb_build_object('action',r.action_kind,'title',r.title,'body',r.body,'priority',r.priority,'assignee',r.assignee_id,'owner',r.updated_by,'dueHours',r.due_hours,'taskApproval',r.task_requires_approval,'sourceBranch',b),case when r.requires_approval then 'awaiting_approval' else 'queued' end,now()+make_interval(mins=>r.delay_minutes))
  on conflict(rule_id,audit_id) do nothing returning id into job;
 end loop;
 return new;
exception when others then
 -- An automation failure must never roll back a booking/payment. No sensitive payload in server log.
 raise warning 'workflow enqueue failed: %',sqlstate; return new;
end $$;
revoke all on function private.workflow_enqueue() from public,anon,authenticated;

-- One bounded, database-native worker, no network calls. Manual and Vercel worker paths remain safe fallbacks.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('serviceops-workflow-worker','* * * * *','select public.workflow_process(null,25)');
