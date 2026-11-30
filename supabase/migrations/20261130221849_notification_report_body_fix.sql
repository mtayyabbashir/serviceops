-- User-scoped due alerts, generated on explicit refresh. Bounded, idempotent and no scheduler dependency.
create or replace function public.notification_refresh(p_tenant_id uuid) returns int
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); x record; n int:=0;
begin
 if not private.notification_member(p_tenant_id) then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('notification.refresh:'||u::text,60,3600) then return 0; end if;
 if to_regclass('public.work_tasks') is not null then
  for x in execute 'select id,branch_id,due_at,assignee_id,priority from public.work_tasks where tenant_id=$1 and status in (''open'',''in_progress'') and due_at<=now() and (private.has_branch_permission($1,branch_id,''task.manage'') or (assignee_id=$2 and private.has_branch_permission($1,branch_id,''task.view_own''))) order by due_at,id limit 100' using p_tenant_id,u loop
   if private.has_branch_permission(p_tenant_id,x.branch_id,'task.manage') then
    perform private.notification_emit(p_tenant_id,x.branch_id,u,'task.manage','tasks',case when x.priority='urgent' then 'urgent' else 'high' end,'Overdue task','An open task is past its due date. Review the task queue.','tasks',x.id,'task:due:'||x.id::text||':'||extract(epoch from x.due_at)::bigint::text);
   else
    perform private.notification_emit(p_tenant_id,x.branch_id,u,'task.view_own','tasks',case when x.priority='urgent' then 'urgent' else 'high' end,'Overdue task','Your task is past its due date. Review your task queue.','tasks',x.id,'task:due:'||x.id::text||':'||extract(epoch from x.due_at)::bigint::text);
   end if;
   n:=n+1;
  end loop;
 end if;
 if to_regclass('public.crm_followups') is not null and private.has_permission(p_tenant_id,'lead.manage') then
  for x in execute 'select f.id,f.lead_id,f.due_at from public.crm_followups f join public.crm_leads l on l.tenant_id=f.tenant_id and l.id=f.lead_id where f.tenant_id=$1 and l.status=''open'' and l.assignee_id=$2 and f.status=''pending'' and f.due_at<=now() order by f.due_at,f.id limit 100' using p_tenant_id,u loop
   perform private.notification_emit(p_tenant_id,null,u,'lead.manage','crm','high','Lead follow-up due','A follow-up for your assigned lead is due. Review the sales pipeline.','leads',x.lead_id,'crm:due:'||x.id::text);
   n:=n+1;
  end loop;
 end if;
 if to_regclass('public.inventory_items') is not null then
  for x in execute 'select id,branch_id,version from public.inventory_items where tenant_id=$1 and active and on_hand<=reorder_level and private.has_branch_permission($1,branch_id,''inventory.manage'') order by id limit 100' using p_tenant_id loop
   perform private.notification_emit(p_tenant_id,x.branch_id,u,'inventory.manage','inventory','high','Low-stock item','An active stock item is at or below its reorder level. Review inventory.','inventory',x.id,'inventory:low:'||x.id::text||':'||x.version::text);
   n:=n+1;
  end loop;
 end if;
 if to_regclass('public.package_purchases') is not null then
  for x in execute 'select id,branch_id,expires_on from public.package_purchases where tenant_id=$1 and status=''active'' and expires_on between (now() at time zone ''Asia/Karachi'')::date and (now() at time zone ''Asia/Karachi'')::date+7 and private.has_branch_permission($1,branch_id,''package.sell'') order by expires_on,id limit 100' using p_tenant_id loop
   perform private.notification_emit(p_tenant_id,x.branch_id,u,'package.sell','packages','normal','Package expiring soon','A package or membership expires within seven days. Review the customer purchases.','packages',x.id,'package:expiry:'||x.id::text||':'||x.expires_on::text);
   n:=n+1;
  end loop;
 end if;

 if to_regclass('public.whatsapp_messages') is not null and private.has_permission(p_tenant_id,'messaging.manage') then
  for x in execute 'select id,branch_id,status from public.whatsapp_messages where tenant_id=$1 and status in (''failed'',''unknown'') and updated_at>now()-interval ''30 days'' order by updated_at desc,id limit 100' using p_tenant_id loop
   perform private.notification_emit(p_tenant_id,null,u,'messaging.manage','messaging','high','WhatsApp delivery needs attention','A message failed or has an uncertain delivery outcome. Review messaging history.','marketing',x.id,'whatsapp:attention:'||x.id::text||':'||x.status);
   n:=n+1;
  end loop;
 end if;
 if to_regclass('public.report_schedule_runs') is not null and to_regclass('public.report_schedules') is not null and private.has_permission(p_tenant_id,'analytics.view') then
  for x in execute 'select r.id,s.branch_id,r.outcome from public.report_schedule_runs r join public.report_schedules s on s.tenant_id=r.tenant_id and s.id=r.schedule_id where r.tenant_id=$1 and s.owner_id=$2 and r.created_at>now()-interval ''30 days'' and (s.branch_id is null or private.has_branch_permission($1,s.branch_id,''analytics.view'')) order by r.created_at desc,r.id limit 100' using p_tenant_id,u loop
   perform private.notification_emit(p_tenant_id,x.branch_id,u,'analytics.view','reports',case when x.outcome='queued' then 'normal' else 'high' end,case when x.outcome='queued' then 'Scheduled report queued' else 'Scheduled report requires attention' end,'Review scheduled report history. Queued is not delivered.','analytics',x.id,'report:run:'||x.id::text);
   n:=n+1;
  end loop;
 end if;
 return n;
end $$;
revoke all on function public.notification_refresh(uuid) from public,anon,authenticated;
grant execute on function public.notification_refresh(uuid) to authenticated;
