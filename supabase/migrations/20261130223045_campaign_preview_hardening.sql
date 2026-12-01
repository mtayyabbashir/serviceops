create or replace function public.campaign_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; v_id uuid; c public.campaigns%rowtype; tm public.campaign_templates%rowtype; cust public.customers%rowtype; prior public.campaign_requests%rowtype; b uuid; seg text; opt boolean; n bigint; dt timestamptz;
begin
 if u is null or not private.mfa_satisfied() or private.session_aal() is distinct from 'aal2' or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>8000 then raise exception 'invalid_campaign'; end if;
 perform pg_advisory_xact_lock(hashtextextended('campaign:'||p_tenant_id::text,0));
 select * into prior from public.campaign_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then
  if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 if not private.rate_limit_hit('campaign.command:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op='consent' then
  if not private.has_permission(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501'; end if;
  select * into cust from public.customers where tenant_id=p_tenant_id and id=(p_payload->>'customerId')::uuid and status='active' for update;
  opt:=(p_payload->>'optedIn')::boolean;
  if not found or cust.email is null or opt is null or (opt and (not cust.marketing_opt_in or p_payload->>'confirmed' is distinct from 'true' or coalesce(p_payload->>'source','') not in ('written','online','verbal'))) then raise exception 'consent_required'; end if;
  insert into public.campaign_consents(tenant_id,customer_id,email,opted_in,source,recorded_by) values(p_tenant_id,cust.id,lower(cust.email::text),opt,case when opt then p_payload->>'source' else 'withdrawal' end,u)
   on conflict(tenant_id,customer_id) do update set email=excluded.email,opted_in=excluded.opted_in,source=excluded.source,recorded_by=u,updated_at=now();
  v_id:=cust.id;
 elsif op='template_create' then
  insert into public.campaign_templates(tenant_id,name,subject,body) values(p_tenant_id,btrim(p_payload->>'name'),btrim(p_payload->>'subject'),btrim(p_payload->>'body')) returning id into v_id;
 elsif op in ('template_edit','template_archive') then
  update public.campaign_templates set name=case when op='template_edit' then btrim(p_payload->>'name') else name end,subject=case when op='template_edit' then btrim(p_payload->>'subject') else subject end,body=case when op='template_edit' then btrim(p_payload->>'body') else body end,active=op<>'template_archive',version=version+1 where tenant_id=p_tenant_id and id=(p_payload->>'templateId')::uuid and active and version=(p_payload->>'version')::int returning id into v_id;
  if not found then raise exception 'stale_template'; end if;
 elsif op in ('create','edit') then
  b:=nullif(p_payload->>'branchId','')::uuid; seg:=p_payload->>'segment';
  if seg is null or seg not in ('all','standard','returning','vip','lapsed') or (b is not null and not exists(select 1 from public.branches where tenant_id=p_tenant_id and id=b and status='active')) then raise exception 'invalid_audience'; end if;
  select * into tm from public.campaign_templates where tenant_id=p_tenant_id and id=(p_payload->>'templateId')::uuid and active;
  if not found then raise exception 'invalid_template'; end if;
  if op='create' then
   insert into public.campaigns(tenant_id,name,template_id,segment,branch_id,created_by) values(p_tenant_id,btrim(p_payload->>'name'),tm.id,seg,b,u) returning id into v_id;
  else
   update public.campaigns set name=btrim(p_payload->>'name'),template_id=tm.id,segment=seg,branch_id=b,version=version+1 where tenant_id=p_tenant_id and id=(p_payload->>'campaignId')::uuid and status='draft' and version=(p_payload->>'version')::int returning id into v_id;
   if not found then raise exception 'stale_campaign'; end if;
  end if;
 elsif op in ('schedule','cancel') then
  select * into c from public.campaigns where tenant_id=p_tenant_id and id=(p_payload->>'campaignId')::uuid for update;
  if not found or c.version is distinct from (p_payload->>'version')::int then raise exception 'stale_campaign'; end if;
  v_id:=c.id;
  if op='schedule' then
   dt:=(p_payload->>'scheduledAt')::timestamptz;
   if c.status<>'draft' or dt is null or dt<now()-interval '1 minute' or dt>now()+interval '90 days' or p_payload->>'confirmed' is distinct from 'true' then raise exception 'invalid_schedule'; end if;
   select * into tm from public.campaign_templates where tenant_id=p_tenant_id and id=c.template_id and active;
   if not found or tm.version is distinct from (p_payload->>'templateVersion')::int then raise exception 'stale_template'; end if;
   insert into public.campaign_recipients(tenant_id,campaign_id,customer_id,email) select p_tenant_id,c.id,a.customer_id,a.email from private.campaign_audience(p_tenant_id,c.segment,c.branch_id) a limit 501;
   get diagnostics n=row_count;
   if n=0 or n>500 or n is distinct from (p_payload->>'expectedCount')::bigint then raise exception 'audience_changed_or_limit'; end if;
   update public.campaigns set status='scheduled',scheduled_at=dt,subject=tm.subject,body=tm.body,business_name=(select name from public.tenants where id=p_tenant_id),version=version+1 where id=c.id;
  else
   if c.status not in ('draft','scheduled','dispatching','dispatched') then raise exception 'invalid_campaign_state'; end if;
   update public.campaigns set status='cancelled',version=version+1 where id=c.id;
   update public.campaign_recipients set status='cancelled' where campaign_id=c.id and status='pending';
  end if;
 else raise exception 'invalid_campaign'; end if;
 insert into public.campaign_requests(tenant_id,request_id,actor_id,payload_hash,result) values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
 perform private.log_audit_event('campaign.changed',p_tenant_id,'campaign',v_id::text,'success',jsonb_build_object('operation',op));
 return v_id;
end $$;
revoke all on function public.campaign_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.campaign_command(uuid,uuid,jsonb) to authenticated;

-- Page-bounded aggregation: avoid silent API truncation for large campaign histories.
create function public.campaign_page_stats(p_tenant_id uuid,p_campaign_ids uuid[])
returns table(campaign_id uuid,status text,total bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.mfa_satisfied() or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_campaign_ids is null or cardinality(p_campaign_ids)>30 then raise exception 'invalid_campaign_page'; end if;
 return query select r.campaign_id,coalesce(e.status,r.status),count(*) from public.campaign_recipients r left join public.email_messages e on e.id=r.message_id and e.tenant_id=r.tenant_id where r.tenant_id=p_tenant_id and r.campaign_id=any(p_campaign_ids) group by 1,2;
end $$;
revoke all on function public.campaign_page_stats(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.campaign_page_stats(uuid,uuid[]) to authenticated;
