-- Industry presets are operational configuration only; do not collect clinical records.
create table public.industry_packs(
 code text primary key,name text not null,customer_label text not null,provider_label text not null,visit_label text not null,
 suggested_services text[] not null,suggested_resources text[] not null,checklist_codes text[] not null
);
insert into public.industry_packs values
('dental','Dental clinic','Patient','Dentist','Treatment visit',array['Consultation','Scaling','Dental follow-up'],array['Dental chair','Sterilization station'],array['room_ready','equipment_ready','administrative_consent_confirmed']),
('medical','Medical & healthcare clinic','Patient','Clinician','Consultation',array['General consultation','Specialist consultation','Follow-up'],array['Consultation room','Examination room'],array['room_ready','equipment_ready','administrative_consent_confirmed']),
('physio','Physiotherapy centre','Patient','Physiotherapist','Therapy session',array['Initial assessment','Therapy session','Follow-up'],array['Treatment bed','Exercise area'],array['room_ready','equipment_ready','administrative_consent_confirmed']),
('aesthetic','Aesthetic clinic','Client','Practitioner','Treatment session',array['Consultation','Skin treatment','Follow-up'],array['Treatment room','Treatment equipment'],array['room_ready','equipment_ready','administrative_consent_confirmed']),
('salon','Salon & spa','Client','Stylist','Service visit',array['Haircut','Styling','Spa service'],array['Styling station','Treatment room'],array['room_ready','equipment_ready','service_preference_confirmed']),
('fitness','Gym & fitness studio','Member','Trainer','Training session',array['Personal training','Fitness assessment','Coaching session'],array['Training station','Studio'],array['equipment_ready','attendance_confirmed']),
('sports','Sports facility','Player','Coach','Facility session',array['Court booking','Coaching session','Facility reservation'],array['Court','Playing area'],array['equipment_ready','attendance_confirmed','facility_rules_acknowledged']),
('diagnostic','Diagnostic centre','Patient','Technician','Diagnostic visit',array['Diagnostic appointment','Imaging appointment','Sample collection visit'],array['Diagnostic room','Collection station'],array['room_ready','equipment_ready','preparation_instructions_acknowledged']);
create table public.industry_settings(
 tenant_id uuid primary key references public.tenants(id),pack_code text not null references public.industry_packs(code),
 enabled boolean not null default false,customer_label text not null check(length(btrim(customer_label)) between 1 and 40),
 provider_label text not null check(length(btrim(provider_label)) between 1 and 40),visit_label text not null check(length(btrim(visit_label)) between 1 and 40),
 version int not null default 1,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now()
);
create table public.industry_service_rules(
 tenant_id uuid not null references public.tenants(id),service_id uuid not null,
 enabled boolean not null default false,minimum_notice_minutes int not null default 0 check(minimum_notice_minutes between 0 and 10080),
 online_allowed boolean not null default true,checklist_codes text[] not null default '{}',
 version int not null default 1,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 primary key(tenant_id,service_id),foreign key(tenant_id,service_id) references public.services(tenant_id,id),
 check(cardinality(checklist_codes)<=8 and checklist_codes <@ array['room_ready','equipment_ready','administrative_consent_confirmed','service_preference_confirmed','attendance_confirmed','facility_rules_acknowledged','preparation_instructions_acknowledged']::text[])
);
create table public.industry_appointment_checks(
 tenant_id uuid not null,appointment_id uuid not null,branch_id uuid not null,check_code text not null,
 pack_code text not null references public.industry_packs(code),rule_version int not null,
 completed_at timestamptz,completed_by uuid references auth.users(id),version int not null default 1,
 primary key(appointment_id,check_code),foreign key(tenant_id,appointment_id) references public.appointments(tenant_id,id),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
 check((completed_at is null)=(completed_by is null))
);
create index industry_checks_tenant_branch on public.industry_appointment_checks(tenant_id,branch_id,appointment_id);
create table public.industry_requests(
 tenant_id uuid not null references public.tenants(id),actor_id uuid not null references auth.users(id),request_id uuid not null,
 fingerprint text not null,result uuid not null,primary key(tenant_id,actor_id,request_id)
);
do $$ declare t text;begin foreach t in array array['industry_packs','industry_settings','industry_service_rules','industry_appointment_checks','industry_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop;end $$;
grant select on public.industry_packs,public.industry_settings,public.industry_service_rules,public.industry_appointment_checks to authenticated;
create policy industry_pack_read on public.industry_packs for select to authenticated using(auth.uid() is not null and private.mfa_satisfied());
create policy industry_settings_read on public.industry_settings for select to authenticated using(private.mfa_satisfied() and (private.has_permission(tenant_id,'settings.manage') or private.has_permission(tenant_id,'appointment.view') or private.has_permission(tenant_id,'appointment.status.update') or private.has_permission(tenant_id,'appointment.create')));
create policy industry_rules_read on public.industry_service_rules for select to authenticated using(private.mfa_satisfied() and (private.has_permission(tenant_id,'settings.manage') or private.has_permission(tenant_id,'service.manage')));
create policy industry_checks_read on public.industry_appointment_checks for select to authenticated using(private.mfa_satisfied() and (private.has_branch_permission(tenant_id,branch_id,'appointment.view') or private.has_branch_permission(tenant_id,branch_id,'appointment.status.update')));
-- Use the same tenant lock for rule changes and appointment insertion. No impact until explicitly enabled.
create function private.industry_booking_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare cfg public.industry_settings%rowtype;r public.industry_service_rules%rowtype;
begin
 if not exists(select 1 from public.industry_settings where tenant_id=new.tenant_id) then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('industry:'||new.tenant_id::text,0));
 select * into cfg from public.industry_settings where tenant_id=new.tenant_id and enabled;
 if not found then return new;end if;
 select * into r from public.industry_service_rules where tenant_id=new.tenant_id and service_id=new.service_id and enabled;
 if not found then return new;end if;
 if new.starts_at<now()+make_interval(mins=>r.minimum_notice_minutes) and r.minimum_notice_minutes>0 then raise exception 'industry_minimum_notice';end if;
 if new.source='online' and not r.online_allowed then raise exception 'industry_online_disabled';end if;
 return new;
end $$;
revoke all on function private.industry_booking_guard() from public,anon,authenticated;
create trigger industry_booking_guard before insert on public.appointments for each row execute function private.industry_booking_guard();
create function private.industry_snapshot() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.industry_appointment_checks(tenant_id,appointment_id,branch_id,check_code,pack_code,rule_version)
 select new.tenant_id,new.id,new.branch_id,c,cfg.pack_code,r.version from public.industry_settings cfg join public.industry_service_rules r on r.tenant_id=cfg.tenant_id cross join lateral unnest(r.checklist_codes) c
 where cfg.tenant_id=new.tenant_id and cfg.enabled and r.service_id=new.service_id and r.enabled;
 return new;
end $$;
revoke all on function private.industry_snapshot() from public,anon,authenticated;
create trigger industry_snapshot after insert on public.appointments for each row execute function private.industry_snapshot();
create function private.industry_transition_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status is distinct from old.status and new.status in ('in_service','completed') and exists(select 1 from public.industry_appointment_checks where appointment_id=old.id and tenant_id=old.tenant_id and completed_at is null) then raise exception 'industry_checklist_incomplete';end if;
 if (new.branch_id,new.service_id,new.tenant_id) is distinct from (old.branch_id,old.service_id,old.tenant_id) and exists(select 1 from public.industry_appointment_checks where appointment_id=old.id) then raise exception 'industry_rebooking_required';end if;
 return new;
end $$;
revoke all on function private.industry_transition_guard() from public,anon,authenticated;
create trigger industry_transition_guard before update of status,branch_id,service_id,tenant_id on public.appointments for each row execute function private.industry_transition_guard();
create function public.industry_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();op text:=p_payload->>'op';cfg public.industry_settings%rowtype;pack public.industry_packs%rowtype;r public.industry_service_rules%rowtype;a public.appointments%rowtype;prior public.industry_requests%rowtype;v uuid;codes text[];done boolean; ver int;
begin
 if u is null or not private.mfa_satisfied() then raise exception 'forbidden' using errcode='42501';end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>4000 then raise exception 'invalid_request';end if;
 if op in ('configure','service_rule') then
 if not private.holds_org_permission(p_tenant_id,'settings.manage') or private.session_aal()<>'aal2' or not private.has_verified_factor() then raise exception 'forbidden' using errcode='42501';end if;
 if op='service_rule' and not private.holds_org_permission(p_tenant_id,'service.manage') then raise exception 'forbidden' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('industry:'||p_tenant_id::text,0));
 else
 select * into a from public.appointments where tenant_id=p_tenant_id and id=(p_payload->>'appointmentId')::uuid for update;
 if not found or not private.has_branch_permission(p_tenant_id,a.branch_id,'appointment.status.update') then raise exception 'forbidden' using errcode='42501';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('industry.req:'||u::text||':'||p_request_id::text,0));
 select * into prior from public.industry_requests where tenant_id=p_tenant_id and actor_id=u and request_id=p_request_id;
 if found then if prior.fingerprint<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict';end if;return prior.result;end if;
 if not private.rate_limit_hit('industry.command:'||u::text,180,3600) then raise exception 'rate_limited';end if;
 ver:=(p_payload->>'version')::int;
 if op='configure' then
 select * into pack from public.industry_packs where code=p_payload->>'pack';if not found then raise exception 'invalid_pack';end if;
 select * into cfg from public.industry_settings where tenant_id=p_tenant_id for update;
 if coalesce(cfg.version,0) is distinct from ver then raise exception 'stale_settings';end if;
 if cfg.pack_code is distinct from pack.code and cfg.tenant_id is not null then
 update public.industry_service_rules set enabled=false,version=version+1,updated_by=u,updated_at=now() where tenant_id=p_tenant_id;
 end if;
 insert into public.industry_settings(tenant_id,pack_code,enabled,customer_label,provider_label,visit_label,updated_by)
 values(p_tenant_id,pack.code,(p_payload->>'enabled')::boolean,btrim(p_payload->>'customerLabel'),btrim(p_payload->>'providerLabel'),btrim(p_payload->>'visitLabel'),u)
 on conflict(tenant_id) do update set pack_code=excluded.pack_code,enabled=excluded.enabled,customer_label=excluded.customer_label,provider_label=excluded.provider_label,visit_label=excluded.visit_label,version=industry_settings.version+1,updated_by=u,updated_at=now();
 v:=p_tenant_id;
 elsif op='service_rule' then
 v:=(p_payload->>'serviceId')::uuid;
 select * into cfg from public.industry_settings where tenant_id=p_tenant_id;
 if not found then raise exception 'configure_pack_first';end if;
 select * into pack from public.industry_packs where code=cfg.pack_code;
 if not exists(select 1 from public.services where tenant_id=p_tenant_id and id=v and status='active') then raise exception 'invalid_service';end if;
 codes:=array(select distinct jsonb_array_elements_text(p_payload->'checks') order by 1);
 if not (codes <@ pack.checklist_codes) then raise exception 'invalid_checklist';end if;
 select * into r from public.industry_service_rules where tenant_id=p_tenant_id and service_id=v for update;
 if coalesce(r.version,0) is distinct from ver then raise exception 'stale_rule';end if;
 insert into public.industry_service_rules(tenant_id,service_id,enabled,minimum_notice_minutes,online_allowed,checklist_codes,updated_by)
 values(p_tenant_id,v,(p_payload->>'enabled')::boolean,(p_payload->>'noticeMinutes')::int,(p_payload->>'onlineAllowed')::boolean,codes,u)
 on conflict(tenant_id,service_id) do update set enabled=excluded.enabled,minimum_notice_minutes=excluded.minimum_notice_minutes,online_allowed=excluded.online_allowed,checklist_codes=excluded.checklist_codes,version=industry_service_rules.version+1,updated_by=u,updated_at=now();
 elsif op='check' then
 if a.status not in ('confirmed','checked_in') then raise exception 'checklist_locked';end if;
 done:=(p_payload->>'done')::boolean;if done is null then raise exception 'invalid_check';end if;
 update public.industry_appointment_checks set completed_at=case when done then now() end,completed_by=case when done then u end,version=version+1
 where tenant_id=p_tenant_id and appointment_id=a.id and check_code=p_payload->>'checkCode' and version=ver;
 if not found then raise exception 'stale_check';end if;v:=a.id;
 else raise exception 'invalid_operation';end if;
 insert into public.industry_requests values(p_tenant_id,u,p_request_id,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('industry.'||op,p_tenant_id,'industry',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.industry_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.industry_command(uuid,uuid,jsonb) to authenticated;
