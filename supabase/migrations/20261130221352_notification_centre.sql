-- Personal in-app notifications; domain permissions are checked again at read time.
create table public.notifications (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenants(id),
 recipient_id uuid not null references auth.users(id) on delete cascade,
 category text not null check(category in ('appointments','finance','workforce','tasks','inventory','crm','packages','messaging','reports')),
 priority text not null check(priority in ('low','normal','high','urgent')),
 title text not null check(length(title) between 1 and 150),
 body text not null check(length(body) between 1 and 500),
 target_module text not null check(target_module in ('appointments','payments','workforce','tasks','inventory','leads','packages','marketing','analytics')),
 resource_id uuid not null,
 branch_id uuid,
 permission_code text not null references public.permissions(code),
 event_key text not null check(length(event_key) between 1 and 200),
 created_at timestamptz not null default now(),
 read_at timestamptz,
 archived_at timestamptz,
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 unique(tenant_id,recipient_id,event_key)
);
create table public.notification_preferences (
 tenant_id uuid not null references public.tenants(id),
 user_id uuid not null references auth.users(id) on delete cascade,
 category text not null check(category in ('appointments','finance','workforce','tasks','inventory','crm','packages','messaging','reports')),
 enabled boolean not null default true,
 updated_at timestamptz not null default now(),
 primary key(tenant_id,user_id,category)
);
create index notifications_inbox on public.notifications(tenant_id,recipient_id,created_at desc,id);
create index notifications_unread on public.notifications(tenant_id,recipient_id) where read_at is null and archived_at is null;
create function private.notification_member(p_tenant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.mfa_satisfied() and exists(
 select 1 from public.memberships m join public.tenants t on t.id=m.tenant_id
 where m.tenant_id=p_tenant and m.user_id=auth.uid() and m.status='active' and t.status in ('trial','active'));
$$;
revoke all on function private.notification_member(uuid) from public,anon,authenticated;
grant execute on function private.notification_member(uuid) to authenticated;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
revoke all on public.notifications,public.notification_preferences from public,anon,authenticated;
grant select on public.notifications,public.notification_preferences to authenticated;
create policy notification_read on public.notifications for select to authenticated using (
 recipient_id=(select auth.uid()) and private.notification_member(tenant_id) and
 (case when branch_id is null then private.has_permission(tenant_id,permission_code)
 else private.has_branch_permission(tenant_id,branch_id,permission_code) end)
);
create policy notification_preference_read on public.notification_preferences for select to authenticated using (
 user_id=(select auth.uid()) and private.notification_member(tenant_id)
);
-- Internal publisher: fixed templates only, never accepts content from a browser.
-- At creation evaluate active role grants; at display evaluate actual session permission/MFA.
create function private.notification_emit(p_tenant uuid,p_branch uuid,p_target uuid,p_permission text,
 p_category text,p_priority text,p_title text,p_body text,p_module text,p_resource uuid,p_key text)
returns void language sql security definer set search_path='' as $$
 insert into public.notifications(tenant_id,recipient_id,category,priority,title,body,target_module,resource_id,branch_id,permission_code,event_key)
 select distinct p_tenant,m.user_id,p_category,p_priority,p_title,p_body,p_module,p_resource,p_branch,p_permission,p_key
 from public.memberships m join public.tenants t on t.id=m.tenant_id and t.status in ('trial','active')
 join public.membership_roles mr on mr.membership_id=m.id and mr.tenant_id=m.tenant_id
 join public.roles r on r.id=mr.role_id and r.status='active' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code=p_permission
 left join public.branches b on b.tenant_id=m.tenant_id and b.id=mr.branch_id
 where m.tenant_id=p_tenant and m.status='active' and (p_target is null or m.user_id=p_target)
 and (mr.branch_id is null or b.status='active')
 and (p_branch is null or ((r.scope='organization' and mr.branch_id is null) or (r.scope='branch' and mr.branch_id=p_branch)))
 and (p_branch is null or exists(select 1 from public.branches x where x.tenant_id=p_tenant and x.id=p_branch and x.status='active'))
 and not exists(select 1 from public.notification_preferences np where np.tenant_id=p_tenant and np.user_id=m.user_id and np.category=p_category and not np.enabled)
 on conflict(tenant_id,recipient_id,event_key) do nothing;
$$;
revoke all on function private.notification_emit(uuid,uuid,uuid,text,text,text,text,text,text,uuid,text) from public,anon,authenticated;
-- Audit-backed integration is independent of optional unmerged feature tables.
-- No patient names, clinical information, phone numbers, payment values or private audit metadata in notifications.
create function private.notification_from_audit() returns trigger language plpgsql security definer set search_path='' as $$
declare
 rid uuid; b uuid; target uuid; staff uuid; req uuid; op text:=new.metadata->>'operation'; k text:='audit:'||new.id::text; low_stock boolean; task_status text; p text; x record;
begin
 if new.tenant_id is null or new.outcome<>'success' or new.resource_id is null or new.resource_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return new; end if;
 rid:=new.resource_id::uuid;
 if new.action in ('appointment.created','appointment.status_changed') then
  select a.branch_id,m.user_id into b,target from public.appointments a left join public.staff_profiles s on s.id=a.staff_id and s.tenant_id=a.tenant_id left join public.memberships m on m.id=s.membership_id and m.tenant_id=a.tenant_id where a.tenant_id=new.tenant_id and a.id=rid;
  if b is null then return new; end if;
  if new.action='appointment.status_changed' and coalesce(new.metadata->>'status','') not in ('cancelled','no_show','completed') then return new; end if;
  p:=case when new.action='appointment.created' then 'New appointment' when new.metadata->>'status'='cancelled' then 'Appointment cancelled' when new.metadata->>'status'='no_show' then 'Appointment no-show' else 'Appointment completed' end;
  perform private.notification_emit(new.tenant_id,b,null,'appointment.view','appointments','normal',p,'Review the appointment in the workspace.','appointments',rid,k);
  if target is not null then perform private.notification_emit(new.tenant_id,b,target,'appointment.view_own','appointments','normal',p,'Review your appointment in the workspace.','appointments',rid,k); end if;
 elsif new.action='payment.recorded' then
  select i.branch_id into b from public.payment_records r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id where r.tenant_id=new.tenant_id and r.id=rid;
  if b is not null then perform private.notification_emit(new.tenant_id,b,null,'finance.view','finance','normal','Payment recorded','A payment has been recorded. Review payments and invoices.','payments',rid,k); end if;
 elsif new.action in ('leave.requested','leave.approved','leave.rejected','leave.cancelled') then
  select l.staff_id,m.user_id,l.requested_by into staff,target,req from public.leave_requests l join public.staff_profiles s on s.id=l.staff_id and s.tenant_id=l.tenant_id left join public.memberships m on m.id=s.membership_id and m.tenant_id=l.tenant_id where l.tenant_id=new.tenant_id and l.id=rid;
  if staff is null then return new; end if;
  if new.action='leave.requested' then
   for x in select sb.branch_id from public.staff_branches sb where sb.tenant_id=new.tenant_id and sb.staff_id=staff loop
    perform private.notification_emit(new.tenant_id,x.branch_id,null,'leave.approve','workforce','high','Leave approval requested','Review the leave request in staff and rosters.','workforce',rid,k);
   end loop;
  else
   p:=case new.action when 'leave.approved' then 'Leave approved' when 'leave.rejected' then 'Leave rejected' else 'Leave cancelled' end;
   if target is not null then perform private.notification_emit(new.tenant_id,null,target,'leave.request','workforce','normal',p,'Review your leave record.','workforce',rid,k); end if;
   if req is not null and req is distinct from target then perform private.notification_emit(new.tenant_id,null,req,'leave.request','workforce','normal',p,'Review the leave record.','workforce',rid,k); end if;
  end if;
 elsif new.action='task.changed' and to_regclass('public.work_tasks') is not null then
  execute 'select branch_id,assignee_id,status from public.work_tasks where tenant_id=$1 and id=$2' into b,target,task_status using new.tenant_id,rid;
  if b is null then return new; end if;
  if op='submit' and task_status='pending_approval' then
   perform private.notification_emit(new.tenant_id,b,null,'task.manage','tasks','high','Task approval requested','A task is ready for independent review.','tasks',rid,k);
  elsif op in ('create','edit','approve','reject','cancel','reopen') and target is not null then
   p:=case op when 'create' then 'Task assigned' when 'edit' then 'Task assignment updated' when 'approve' then 'Task approved' when 'reject' then 'Task returned for changes' when 'cancel' then 'Task cancelled' else 'Task reopened' end;
   perform private.notification_emit(new.tenant_id,b,target,'task.view_own','tasks',case when op='reject' then 'high' else 'normal' end,p,'Review the task in your task queue.','tasks',rid,k);
   perform private.notification_emit(new.tenant_id,b,target,'task.manage','tasks','normal',p,'Review the task in your task queue.','tasks',rid,k);
  end if;
 elsif new.action='lead.changed' and op in ('create','edit') and to_regclass('public.crm_leads') is not null then
  execute 'select assignee_id from public.crm_leads where tenant_id=$1 and id=$2' into target using new.tenant_id,rid;
  if target is not null then perform private.notification_emit(new.tenant_id,null,target,'lead.manage','crm','normal','Lead assignment updated','Review the lead in the sales pipeline.','leads',rid,k); end if;
 elsif new.action='inventory.changed' and to_regclass('public.inventory_items') is not null then
  -- A movement or receipt may reference its own ID, so use the recorded branch to detect low stock.
  if coalesce(new.metadata->>'branch_id','') ~ '^[0-9a-fA-F-]{36}$' then
   b:=(new.metadata->>'branch_id')::uuid;
   execute 'select exists(select 1 from public.inventory_items where tenant_id=$1 and branch_id=$2 and active and on_hand<=reorder_level)' into low_stock using new.tenant_id,b;
   if low_stock then perform private.notification_emit(new.tenant_id,b,null,'inventory.manage','inventory','high','Low stock requires attention','One or more active stock items are at or below their reorder level.','inventory',rid,k); end if;
  end if;
 elsif new.action='package.changed' and op in ('sell','renew','refund') and to_regclass('public.package_purchases') is not null then
  execute 'select branch_id from public.package_purchases where tenant_id=$1 and id=$2' into b using new.tenant_id,rid;
  if b is not null then perform private.notification_emit(new.tenant_id,b,null,'package.sell','packages','normal','Package transaction recorded','Review the package or membership transaction.','packages',rid,k); end if;
 end if;
 return new;
end $$;
revoke all on function private.notification_from_audit() from public,anon,authenticated;
create trigger notification_from_audit after insert on public.audit_events for each row execute function private.notification_from_audit();
-- Personal state changes only. No direct table mutation grants, no arbitrary notification publishing.
create function public.notification_command(p_tenant_id uuid,p_payload jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; n int; v_category text; v_enabled boolean; v_id uuid;
begin
 if not private.notification_member(p_tenant_id) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>2000 then raise exception 'invalid_notification_command'; end if;
 if not private.rate_limit_hit('notification.command:'||u::text,300,3600) then raise exception 'rate_limited'; end if;
 if op='preference' then
  v_category:=p_payload->>'category'; v_enabled:=(p_payload->>'enabled')::boolean;
  insert into public.notification_preferences(tenant_id,user_id,category,enabled) values(p_tenant_id,u,v_category,v_enabled)
  on conflict(tenant_id,user_id,category) do update set enabled=excluded.enabled,updated_at=now();
  return 1;
 elsif op in ('read','unread','archive','restore','read_all') then
  v_id:=nullif(p_payload->>'notificationId','')::uuid;
  update public.notifications set
   read_at=case when op in ('read','read_all') then coalesce(read_at,now()) when op='unread' then null else read_at end,
   archived_at=case when op='archive' then coalesce(archived_at,now()) when op='restore' then null else archived_at end
  where tenant_id=p_tenant_id and recipient_id=u and
   ((op='read_all' and archived_at is null and read_at is null) or (op<>'read_all' and id=v_id))
   and (case when branch_id is null then private.has_permission(tenant_id,permission_code) else private.has_branch_permission(tenant_id,branch_id,permission_code) end);
  get diagnostics n=row_count;
  return n;
 else raise exception 'invalid_notification_command'; end if;
end $$;
revoke all on function public.notification_command(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.notification_command(uuid,jsonb) to authenticated;
create function public.notification_unread(p_tenant_id uuid)
returns bigint language sql stable security invoker set search_path='' as $$
 select count(*) from public.notifications where tenant_id=p_tenant_id and recipient_id=auth.uid() and read_at is null and archived_at is null;
$$;
revoke all on function public.notification_unread(uuid) from public,anon,authenticated;
grant execute on function public.notification_unread(uuid) to authenticated;
