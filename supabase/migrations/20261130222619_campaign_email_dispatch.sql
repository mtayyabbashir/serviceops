alter table public.email_messages drop constraint email_messages_type_check;
alter table public.email_messages add constraint email_messages_type_check check(type in ('system_notice','invitation','marketing_campaign'));
CREATE OR REPLACE FUNCTION public.email_enqueue(p_type text, p_recipient text, p_variables jsonb, p_idempotency_key text, p_tenant_id uuid DEFAULT NULL::uuid, p_recipient_user_id uuid DEFAULT NULL::uuid, p_related_type text DEFAULT NULL::text, p_related_id uuid DEFAULT NULL::uuid, p_template_version integer DEFAULT 1)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := private.email_normalize(p_recipient);
  v_existing public.email_messages;
  v_id uuid;
  v_suppressed boolean;
begin
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 200
     or p_idempotency_key ~ '[[:cntrl:][:space:]]' then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if v_email is null or length(v_email) > 254
     or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'invalid_recipient' using errcode = 'P0001';
  end if;
  if p_type is null or p_type not in ('system_notice', 'invitation', 'marketing_campaign') then
    raise exception 'unknown_template' using errcode = 'P0001';
  end if;
  if p_variables is null or jsonb_typeof(p_variables) <> 'object' or pg_column_size(p_variables) > 16384 then
    raise exception 'invalid_variables' using errcode = 'P0001';
  end if;

  v_suppressed := exists (select 1 from public.email_suppressions s
                           where s.email = v_email::extensions.citext and s.lifted_at is null);

  insert into public.email_messages (tenant_id, type, template_version, idempotency_key, recipient_email,
                                     recipient_user_id, related_type, related_id, status)
  values (p_tenant_id, p_type, coalesce(p_template_version, 1), p_idempotency_key, v_email,
          p_recipient_user_id, p_related_type, p_related_id,
          case when v_suppressed then 'suppressed' else 'queued' end)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    -- The key exists: same message only if everything that identifies it matches (no cross-tenant
    -- answer for a reused key).
    select * into v_existing from public.email_messages where idempotency_key = p_idempotency_key;
    if v_existing.type <> p_type
       or v_existing.recipient_email <> v_email::extensions.citext
       or v_existing.tenant_id is distinct from p_tenant_id
       or v_existing.related_type is distinct from p_related_type
       or v_existing.related_id is distinct from p_related_id then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return v_existing.id;
  end if;

  if not v_suppressed then
    insert into private.email_payloads (message_id, variables) values (v_id, p_variables);
  end if;
  return v_id;
end;
$function$
;

create function public.campaign_dispatch(p_limit int default 25) returns int
language plpgsql security definer set search_path='' as $$
declare c public.campaigns%rowtype; r public.campaign_recipients%rowtype; mid uuid; n int:=0; cap int:=greatest(1,least(coalesce(p_limit,25),50));
begin
 for c in select * from public.campaigns where status in ('scheduled','dispatching') and scheduled_at<=now() order by scheduled_at,id limit 5 for update skip locked loop
  if not exists(select 1 from public.tenants where id=c.tenant_id and status in ('active','trial')) or (c.branch_id is not null and not exists(select 1 from public.branches where tenant_id=c.tenant_id and id=c.branch_id and status='active')) then
   update public.campaigns set status='cancelled',version=version+1 where id=c.id;
   update public.campaign_recipients set status='cancelled' where campaign_id=c.id and status='pending';
   continue;
  end if;
  update public.campaigns set status='dispatching' where id=c.id;
  for r in select * from public.campaign_recipients where campaign_id=c.id and status='pending' order by id limit (cap-n) for update loop
   if exists(select 1 from private.campaign_audience(c.tenant_id,'all',null) a where a.customer_id=r.customer_id and a.email=r.email) then
    mid:=public.email_enqueue('marketing_campaign',r.email,jsonb_build_object('heading',c.subject,'message',c.body,'businessName',c.business_name,'unsubscribeToken',r.unsubscribe_token), 'campaign:'||r.id::text,c.tenant_id,null,'campaign_recipient',r.id,1);
    update public.campaign_recipients set message_id=mid,status='queued' where id=r.id;
   else update public.campaign_recipients set status='skipped' where id=r.id; end if;
   n:=n+1;
  end loop;
  if not exists(select 1 from public.campaign_recipients where campaign_id=c.id and status='pending') then update public.campaigns set status='dispatched',version=version+1 where id=c.id; end if;
  exit when n>=cap;
 end loop;
 return n;
end $$;
revoke all on function public.campaign_dispatch(int) from public,anon,authenticated;
grant execute on function public.campaign_dispatch(int) to service_role;
-- Cancellation also applies after all recipients have been handed to the outbox.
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
   if not found then raise exception 'invalid_template'; end if;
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
