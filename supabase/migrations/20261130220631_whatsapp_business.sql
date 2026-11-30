-- Transactional, consent-gated WhatsApp appointment notifications. Credentials stay outside the database.
create table public.whatsapp_settings (
 tenant_id uuid primary key references public.tenants(id),
 enabled boolean not null default false,
 confirmations boolean not null default true,
 reminders boolean not null default true,
 reminder_hours int not null default 24 check(reminder_hours between 1 and 168),
 version int not null default 1,
 updated_at timestamptz not null default now()
);
create table public.whatsapp_consents (
 tenant_id uuid not null,
 customer_id uuid not null,
 phone text not null check(phone ~ '^\+[1-9][0-9]{7,14}$'),
 opted_in boolean not null,
 source text not null check(source in ('written','verbal','online','withdrawal')),
 recorded_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now(),
 primary key(tenant_id,customer_id),
 foreign key(tenant_id,customer_id) references public.customers(tenant_id,id)
);
create table public.whatsapp_messages (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null,
 branch_id uuid not null,
 appointment_id uuid not null,
 customer_id uuid not null,
 appointment_start timestamptz not null,
 kind text not null check(kind in ('confirmation','reminder')),
 due_at timestamptz not null,
 status text not null default 'queued' check(status in ('queued','sending','accepted','delivered','read','failed','cancelled','unknown')),
 provider_id text unique,
 error_code text,
 attempt int not null default 0,
 claimed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 foreign key(tenant_id,appointment_id) references public.appointments(tenant_id,id),
 foreign key(tenant_id,customer_id) references public.customers(tenant_id,id),
 unique(tenant_id,appointment_id,appointment_start,kind)
);
create index whatsapp_due_idx on public.whatsapp_messages(tenant_id,due_at) where status='queued';
create table public.whatsapp_requests (
 tenant_id uuid not null references public.tenants(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 payload_hash text not null,
 result uuid not null,
 primary key(tenant_id,request_id)
);
do $$ declare t text; begin
 foreach t in array array['whatsapp_settings','whatsapp_consents','whatsapp_messages','whatsapp_requests'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  if t<>'whatsapp_requests' then
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy whatsapp_read on public.%I for select to authenticated using ((select private.mfa_satisfied()) and private.has_permission(tenant_id,''messaging.manage''))',t);
  end if;
 end loop;
end $$;
create function public.whatsapp_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; prior public.whatsapp_requests%rowtype; c public.customers%rowtype; v_id uuid; v_source text; v_opt boolean;
begin
 if u is null or not coalesce(private.mfa_satisfied(),false) or private.session_aal() is distinct from 'aal2' or not private.has_permission(p_tenant_id,'messaging.manage') then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>2000 then raise exception 'invalid_command'; end if;
 perform pg_advisory_xact_lock(hashtextextended('whatsapp:'||p_tenant_id::text,0));
 select * into prior from public.whatsapp_requests where tenant_id=p_tenant_id and request_id=p_request_id;
 if found then
  if prior.actor_id<>u or prior.payload_hash<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 if not private.rate_limit_hit('whatsapp.command:'||u::text,100,3600) then raise exception 'rate_limited'; end if;
 if op='settings' then
  insert into public.whatsapp_settings(tenant_id) values(p_tenant_id) on conflict do nothing;
  update public.whatsapp_settings set enabled=(p_payload->>'enabled')::boolean,confirmations=(p_payload->>'confirmations')::boolean,reminders=(p_payload->>'reminders')::boolean,reminder_hours=(p_payload->>'reminderHours')::int,version=version+1,updated_at=now() where tenant_id=p_tenant_id and version=(p_payload->>'version')::int;
  if not found then raise exception 'stale_settings'; end if;
  v_id:=p_tenant_id;
 elsif op='consent' then
  if not private.has_permission(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501'; end if;
  select * into c from public.customers where tenant_id=p_tenant_id and id=(p_payload->>'customerId')::uuid and status='active' for update;
  if not found or c.phone_e164 is null then raise exception 'invalid_customer'; end if;
  v_opt:=(p_payload->>'optedIn')::boolean;
  v_source:=case when v_opt then p_payload->>'source' else 'withdrawal' end;
  if v_opt is null or v_source is null or (v_opt and (v_source not in ('written','verbal','online') or (p_payload->>'confirmed') is distinct from 'true')) then raise exception 'consent_required'; end if;
  insert into public.whatsapp_consents(tenant_id,customer_id,phone,opted_in,source,recorded_by)
   values(p_tenant_id,c.id,c.phone_e164,v_opt,v_source,u)
   on conflict(tenant_id,customer_id) do update set phone=excluded.phone,opted_in=excluded.opted_in,source=excluded.source,recorded_by=u,updated_at=now();
  if not v_opt then update public.whatsapp_messages set status='cancelled',updated_at=now() where tenant_id=p_tenant_id and customer_id=c.id and status='queued'; end if;
  v_id:=c.id;
 else raise exception 'invalid_command'; end if;
 insert into public.whatsapp_requests(tenant_id,request_id,actor_id,payload_hash,result) values(p_tenant_id,p_request_id,u,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v_id);
 perform private.log_audit_event('whatsapp.changed',p_tenant_id,'whatsapp',v_id::text,'success',jsonb_build_object('operation',op));
 return v_id;
end $$;
revoke all on function public.whatsapp_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.whatsapp_command(uuid,uuid,jsonb) to authenticated;
create function private.whatsapp_appointment_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.whatsapp_settings%rowtype;
begin
 if TG_OP='UPDATE' then
  if (old.starts_at,old.status,old.customer_id,old.branch_id) is not distinct from (new.starts_at,new.status,new.customer_id,new.branch_id) then return new; end if;
  update public.whatsapp_messages set status='cancelled',updated_at=now() where tenant_id=new.tenant_id and appointment_id=new.id and status='queued' and (new.status<>'confirmed' or appointment_start<>new.starts_at or customer_id<>new.customer_id or branch_id<>new.branch_id);
 end if;
 if new.status<>'confirmed' or new.starts_at<=now() then return new; end if;
 select * into s from public.whatsapp_settings where tenant_id=new.tenant_id and enabled;
 if not found or not exists(select 1 from public.whatsapp_consents o join public.customers c on c.tenant_id=o.tenant_id and c.id=o.customer_id and c.phone_e164=o.phone where o.tenant_id=new.tenant_id and o.customer_id=new.customer_id and o.opted_in and c.status='active') then return new; end if;
 if s.confirmations then
  insert into public.whatsapp_messages(tenant_id,branch_id,appointment_id,customer_id,appointment_start,kind,due_at) values(new.tenant_id,new.branch_id,new.id,new.customer_id,new.starts_at,'confirmation',now()) on conflict do nothing;
 end if;
 if s.reminders then
  insert into public.whatsapp_messages(tenant_id,branch_id,appointment_id,customer_id,appointment_start,kind,due_at) values(new.tenant_id,new.branch_id,new.id,new.customer_id,new.starts_at,'reminder',greatest(now(),new.starts_at-make_interval(hours=>s.reminder_hours))) on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function private.whatsapp_appointment_changed() from public,anon,authenticated;
create trigger whatsapp_appointment_changed after insert or update of starts_at,status,customer_id,branch_id on public.appointments for each row execute function private.whatsapp_appointment_changed();
-- Explicit tenant binding: a credential configured for one business never claims another business's messages.
-- Ambiguous external outcomes are never automatically retried (Meta send is not guaranteed idempotent).
create function public.whatsapp_claim(p_tenant_id uuid,p_limit int default 5)
returns table(id uuid,attempt int,kind text,phone text,appointment_start timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 update public.whatsapp_messages m set status='unknown',error_code='claim_expired',updated_at=now() where m.tenant_id=p_tenant_id and m.status='sending' and m.claimed_at<now()-interval '5 minutes';
 update public.whatsapp_messages m set status='cancelled',updated_at=now() where m.tenant_id=p_tenant_id and m.status='queued' and not exists(
  select 1 from public.appointments a join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id
  join public.whatsapp_consents o on o.tenant_id=c.tenant_id and o.customer_id=c.id and o.phone=c.phone_e164 and o.opted_in
  join public.whatsapp_settings s on s.tenant_id=a.tenant_id and s.enabled
  join public.tenants t on t.id=a.tenant_id and t.status in ('active','trial')
  join public.branches b on b.tenant_id=a.tenant_id and b.id=a.branch_id and b.status='active'
  where a.tenant_id=m.tenant_id and a.id=m.appointment_id and a.customer_id=m.customer_id and a.branch_id=m.branch_id and a.starts_at=m.appointment_start and a.status='confirmed' and a.starts_at>now() and c.status='active' and ((m.kind='confirmation' and s.confirmations) or (m.kind='reminder' and s.reminders)));
 return query with candidates as (
  select m.id,c.phone_e164 from public.whatsapp_messages m join public.customers c on c.tenant_id=m.tenant_id and c.id=m.customer_id
  where m.tenant_id=p_tenant_id and m.status='queued' and m.due_at<=now() order by m.due_at,m.id limit greatest(1,least(coalesce(p_limit,5),10)) for update of m skip locked
 ), changed as (
  update public.whatsapp_messages m set status='sending',attempt=m.attempt+1,claimed_at=now(),updated_at=now() from candidates c where m.id=c.id
  returning m.id,m.attempt,m.kind,c.phone_e164,m.appointment_start
 ) select * from changed;
end $$;
revoke all on function public.whatsapp_claim(uuid,int) from public,anon,authenticated;
grant execute on function public.whatsapp_claim(uuid,int) to service_role;
create function public.whatsapp_finish(p_tenant_id uuid,p_id uuid,p_attempt int,p_status text,p_provider_id text default null,p_error text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_status not in ('accepted','failed','unknown') or (p_status='accepted' and (p_provider_id is null or length(p_provider_id)>300)) or length(coalesce(p_error,''))>80 then raise exception 'invalid_result'; end if;
 update public.whatsapp_messages set status=p_status,provider_id=p_provider_id,error_code=p_error,updated_at=now()
 where tenant_id=p_tenant_id and id=p_id and attempt=p_attempt and status='sending';
 return found;
end $$;
revoke all on function public.whatsapp_finish(uuid,uuid,int,text,text,text) from public,anon,authenticated;
grant execute on function public.whatsapp_finish(uuid,uuid,int,text,text,text) to service_role;
create function public.whatsapp_delivery(p_tenant_id uuid,p_provider_id text,p_status text,p_message_id uuid default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_status not in ('accepted','delivered','read','failed') or length(coalesce(p_provider_id,'')) not between 1 and 300 then return false; end if;
 update public.whatsapp_messages m set provider_id=p_provider_id,status=p_status,updated_at=now()
 where m.tenant_id=p_tenant_id and (m.provider_id=p_provider_id or (m.id=p_message_id and m.provider_id is null))
 and m.status in ('sending','unknown','accepted','delivered','read','failed')
 and case p_status when 'accepted' then m.status in ('sending','unknown','accepted') when 'delivered' then m.status in ('sending','unknown','accepted','delivered','failed') when 'read' then true else m.status in ('sending','unknown','accepted','failed') end;
 return found;
end $$;
revoke all on function public.whatsapp_delivery(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.whatsapp_delivery(uuid,text,text,uuid) to service_role;
