-- External integrations are opt-in and credentials never appear in readable tables or audit metadata.
create table public.integration_keys(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 name text not null check(length(btrim(name)) between 1 and 100),
 prefix text not null unique check(prefix ~ '^[a-f0-9]{16}$'),
 secret_hash text not null unique check(secret_hash ~ '^[a-f0-9]{64}$'),
 scopes text[] not null check(cardinality(scopes) between 1 and 3 and scopes <@ array['branches.read','services.read','appointments.read']::text[]),
 branch_id uuid, owner_id uuid not null references auth.users(id),
 expires_at timestamptz not null, revoked_at timestamptz, created_at timestamptz not null default now(), last_used_at timestamptz,
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id), unique(tenant_id,id)
);
create table public.integration_usage(
 tenant_id uuid not null, key_id uuid not null, day date not null, endpoint text not null,
 success_count bigint not null default 0, denied_count bigint not null default 0,
 primary key(key_id,day,endpoint), foreign key(tenant_id,key_id) references public.integration_keys(tenant_id,id)
);
create table public.integration_hooks(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check(length(btrim(name)) between 1 and 100),
 destination text not null check(length(destination) between 12 and 500 and destination ~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/%-]*)?$'),
 events text[] not null check(cardinality(events) between 1 and 2 and events <@ array['appointment.created','appointment.status_changed']::text[]),
 branch_id uuid, owner_id uuid not null references auth.users(id), enabled boolean not null default false,
 version int not null default 1, signing_version int not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(tenant_id,branch_id) references public.branches(tenant_id,id), unique(tenant_id,id)
);
create table public.integration_deliveries(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null, hook_id uuid not null, hook_version int not null, audit_id bigint not null references public.audit_events(id),
 payload jsonb not null, status text not null default 'queued' check(status in ('queued','leased','delivered','failed','cancelled')),
 attempts int not null default 0, next_at timestamptz not null default now(), lease_id uuid, lease_until timestamptz,
 http_status int, error_code text, created_at timestamptz not null default now(), finished_at timestamptz,
 unique(hook_id,audit_id), foreign key(tenant_id,hook_id) references public.integration_hooks(tenant_id,id)
);
create table public.integration_requests(
 tenant_id uuid not null references public.tenants(id), actor_id uuid not null references auth.users(id), request_id uuid not null, fingerprint text not null,result uuid not null,
 primary key(tenant_id,actor_id,request_id)
);
create index integration_due_idx on public.integration_deliveries(next_at,id) where status in ('queued','leased');
create index integration_history_idx on public.integration_deliveries(tenant_id,created_at desc);
do $$ declare t text; begin foreach t in array array['integration_keys','integration_usage','integration_hooks','integration_deliveries','integration_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop; end $$;
-- Recheck the issuing user's current organization grant and source permission, even in background jobs.
create function private.integration_actor(t uuid,u uuid,perm text,b uuid default null) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m join public.tenants te on te.id=m.tenant_id and te.status in ('trial','active')
 join public.membership_roles mr on mr.tenant_id=m.tenant_id and mr.membership_id=m.id and mr.branch_id is null
 join public.roles r on r.id=mr.role_id and r.status='active' and r.scope='organization' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code=perm
 join auth.users au on au.id=m.user_id and (au.banned_until is null or au.banned_until<=now())
 where m.tenant_id=t and m.user_id=u and m.status='active'
 and exists(select 1 from auth.mfa_factors f where f.user_id=u and f.status='verified')
 and (b is null or exists(select 1 from public.branches br where br.tenant_id=t and br.id=b and br.status='active')));
$$;
revoke all on function private.integration_actor(uuid,uuid,text,uuid) from public,anon,authenticated;
create function private.integration_admin(t uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.session_aal()='aal2' and private.has_verified_factor() and private.holds_org_permission(t,'settings.manage');
$$;
revoke all on function private.integration_admin(uuid) from public,anon,authenticated;
grant execute on function private.integration_admin(uuid) to authenticated;
grant select on public.integration_usage,public.integration_hooks,public.integration_deliveries to authenticated;
create policy integration_usage_read on public.integration_usage for select to authenticated using(private.integration_admin(tenant_id));
create policy integration_hooks_read on public.integration_hooks for select to authenticated using(private.integration_admin(tenant_id));
create policy integration_deliveries_read on public.integration_deliveries for select to authenticated using(private.integration_admin(tenant_id));
create function public.integration_key_list(p_tenant_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.integration_admin(p_tenant_id) then raise exception 'forbidden' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(k)),'[]') from (select id,name,prefix,scopes,branch_id,expires_at,revoked_at,created_at,last_used_at from public.integration_keys where tenant_id=p_tenant_id order by created_at desc limit 100) k);
end $$;
revoke all on function public.integration_key_list(uuid) from public,anon,authenticated;
grant execute on function public.integration_key_list(uuid) to authenticated;
create function private.integration_scope_permission(s text) returns text language sql immutable set search_path='' as $$
 select case s when 'branches.read' then 'branch.view' when 'services.read' then 'service.manage' when 'appointments.read' then 'appointment.view' end;
$$;
revoke all on function private.integration_scope_permission(text) from public,anon,authenticated;
create function public.integration_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; b uuid; v uuid; k public.integration_keys%rowtype; h public.integration_hooks%rowtype; old public.integration_requests%rowtype; scopes text[]; ev text[]; exp timestamptz; s text;
begin
 if not private.integration_admin(p_tenant_id) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>3500 then raise exception 'invalid_request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('integrations:'||p_tenant_id::text,0));
 select * into old from public.integration_requests where tenant_id=p_tenant_id and actor_id=u and request_id=p_request_id;
 if found then if old.fingerprint<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict'; end if; return old.result; end if;
 if not private.rate_limit_hit('integration.admin:'||u::text,60,3600) then raise exception 'rate_limited'; end if;
 if op in ('key_create','key_rotate') then
 b:=nullif(p_payload->>'branchId','')::uuid;
 scopes:=array(select distinct jsonb_array_elements_text(p_payload->'scopes'));
 exp:=(p_payload->>'expiresAt')::timestamptz;
 if exp is null or exp<=now() or exp>now()+interval '366 days' or cardinality(scopes) not between 1 and 3 then raise exception 'invalid_key'; end if;
 if not private.integration_actor(p_tenant_id,u,'settings.manage',b) then raise exception 'invalid_branch'; end if;
 foreach s in array scopes loop if private.integration_scope_permission(s) is null or not private.integration_actor(p_tenant_id,u,private.integration_scope_permission(s),b) then raise exception 'scope_denied'; end if; end loop;
 if op='key_rotate' then
 select * into k from public.integration_keys where tenant_id=p_tenant_id and id=(p_payload->>'id')::uuid and revoked_at is null for update;
 if not found then raise exception 'key_unavailable'; end if;
 if scopes<>k.scopes or b is distinct from k.branch_id then raise exception 'rotation_scope_changed'; end if;
 update public.integration_keys set revoked_at=now() where id=k.id;
 end if;
 if (select count(*) from public.integration_keys where tenant_id=p_tenant_id and revoked_at is null and expires_at>now())>=10 then raise exception 'key_limit'; end if;
 insert into public.integration_keys(tenant_id,name,prefix,secret_hash,scopes,branch_id,owner_id,expires_at) values(p_tenant_id,btrim(p_payload->>'name'),p_payload->>'prefix',p_payload->>'hash',scopes,b,u,exp) returning id into v;
 elsif op='key_revoke' then
 update public.integration_keys set revoked_at=coalesce(revoked_at,now()) where tenant_id=p_tenant_id and id=(p_payload->>'id')::uuid returning id into v;
 if not found then raise exception 'key_unavailable'; end if;
 elsif op='hook_create' then
 b:=nullif(p_payload->>'branchId','')::uuid;ev:=array(select distinct jsonb_array_elements_text(p_payload->'events'));
 if not private.integration_actor(p_tenant_id,u,'appointment.view',b) then raise exception 'scope_denied'; end if;
 if (select count(*) from public.integration_hooks where tenant_id=p_tenant_id)>=10 then raise exception 'hook_limit'; end if;
 insert into public.integration_hooks(tenant_id,name,destination,events,branch_id,owner_id) values(p_tenant_id,btrim(p_payload->>'name'),p_payload->>'destination',ev,b,u) returning id into v;
 elsif op in ('hook_enable','hook_disable','hook_rotate') then
 select * into h from public.integration_hooks where tenant_id=p_tenant_id and id=(p_payload->>'id')::uuid and version=(p_payload->>'version')::int for update;
 if not found then raise exception 'stale_hook'; end if;
 if op='hook_enable' and not private.integration_actor(p_tenant_id,u,'appointment.view',h.branch_id) then raise exception 'scope_denied'; end if;
 update public.integration_hooks set enabled=(op='hook_enable'),version=version+1,signing_version=signing_version+case when op='hook_rotate' then 1 else 0 end,owner_id=u,updated_at=now() where id=h.id returning id into v;
 else raise exception 'invalid_operation'; end if;
 insert into public.integration_requests values(p_tenant_id,u,p_request_id,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 perform private.log_audit_event('integration.changed',p_tenant_id,'integration',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.integration_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.integration_command(uuid,uuid,jsonb) to authenticated;
-- Only the trusted HTTP handler can pass a hashed bearer credential. No caller-supplied tenant.
create function public.integration_read(p_prefix text,p_hash text,p_scope text,p_after uuid default null,p_limit int default 50) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.integration_keys%rowtype; result jsonb; lim int:=greatest(1,least(coalesce(p_limit,50),100)); allowed boolean; day_now date:=(now() at time zone 'UTC')::date;
begin
 if p_prefix is null or p_hash is null or p_scope not in ('branches.read','services.read','appointments.read') then return jsonb_build_object('status',401); end if;
 select * into k from public.integration_keys where prefix=p_prefix and secret_hash=p_hash and revoked_at is null and expires_at>now() for update;
 if not found then return jsonb_build_object('status',401); end if;
 allowed:=p_scope=any(k.scopes) and private.integration_actor(k.tenant_id,k.owner_id,'settings.manage',k.branch_id) and private.integration_actor(k.tenant_id,k.owner_id,private.integration_scope_permission(p_scope),k.branch_id);
 if not allowed then
 insert into public.integration_usage(tenant_id,key_id,day,endpoint,denied_count) values(k.tenant_id,k.id,day_now,p_scope,1) on conflict(key_id,day,endpoint) do update set denied_count=integration_usage.denied_count+1;
 return jsonb_build_object('status',403); end if;
 if not private.rate_limit_hit('integration.key:'||k.id::text,60,60) or not private.rate_limit_hit('integration.daily:'||k.id::text,5000,86400) then return jsonb_build_object('status',429); end if;
 if p_scope='branches.read' then
 select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') into result from (select id,name,city,time_zone,opens_at,closes_at from public.branches where tenant_id=k.tenant_id and status='active' and (k.branch_id is null or id=k.branch_id) and (p_after is null or id>p_after) order by id limit lim) x;
 elsif p_scope='services.read' then
 select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') into result from (select s.id,s.name,s.duration_minutes,s.price_paisa,s.currency,s.online_bookable from public.services s where s.tenant_id=k.tenant_id and s.status='active' and (k.branch_id is null or exists(select 1 from public.service_branches sb where sb.tenant_id=k.tenant_id and sb.branch_id=k.branch_id and sb.service_id=s.id)) and (p_after is null or s.id>p_after) order by s.id limit lim) x;
 else
 select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') into result from (select id,branch_id,service_id,starts_at,ends_at,status,version from public.appointments where tenant_id=k.tenant_id and (k.branch_id is null or branch_id=k.branch_id) and starts_at>=now()-interval '90 days' and starts_at<=now()+interval '366 days' and (p_after is null or id>p_after) order by id limit lim) x;
 end if;
 update public.integration_keys set last_used_at=now() where id=k.id;
 insert into public.integration_usage(tenant_id,key_id,day,endpoint,success_count) values(k.tenant_id,k.id,day_now,p_scope,1) on conflict(key_id,day,endpoint) do update set success_count=integration_usage.success_count+1;
 return jsonb_build_object('status',200,'data',result,'next_cursor',case when jsonb_array_length(result)=lim then result->(lim-1)->>'id' end);
end $$;
revoke all on function public.integration_read(text,text,text,uuid,int) from public,anon,authenticated;
grant execute on function public.integration_read(text,text,text,uuid,int) to service_role;
create function private.integration_enqueue() returns trigger language plpgsql security definer set search_path='' as $$
declare a public.appointments%rowtype; h public.integration_hooks%rowtype;
begin
 if new.tenant_id is null or new.outcome<>'success' or new.action not in ('appointment.created','appointment.status_changed') or new.resource_id is null or new.resource_id !~ '^[0-9a-fA-F-]{36}$' then return new; end if;
 if not exists(select 1 from public.integration_hooks where tenant_id=new.tenant_id and enabled and new.action=any(events)) then return new; end if;
 select * into a from public.appointments where tenant_id=new.tenant_id and id=new.resource_id::uuid;
 if not found then return new; end if;
 for h in select * from public.integration_hooks where tenant_id=new.tenant_id and enabled and new.action=any(events) and (branch_id is null or branch_id=a.branch_id) loop
 if private.integration_actor(h.tenant_id,h.owner_id,'settings.manage',h.branch_id) and private.integration_actor(h.tenant_id,h.owner_id,'appointment.view',h.branch_id) then
 insert into public.integration_deliveries(tenant_id,hook_id,hook_version,audit_id,payload) values(h.tenant_id,h.id,h.version,new.id,jsonb_build_object('event',new.action,'occurred_at',new.occurred_at,'data',jsonb_build_object('appointment_id',a.id,'branch_id',a.branch_id,'service_id',a.service_id,'status',a.status,'version',a.version))) on conflict(hook_id,audit_id) do nothing;
 end if;end loop;return new;
exception when others then raise warning 'integration enqueue failed: %',sqlstate;return new;
end $$;
revoke all on function private.integration_enqueue() from public,anon,authenticated;
create trigger integration_on_audit after insert on public.audit_events for each row execute function private.integration_enqueue();
create function public.integration_claim(p_limit int default 5) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.integration_deliveries%rowtype; h public.integration_hooks%rowtype; result jsonb:='[]'; lease uuid;
begin
 for d in select * from public.integration_deliveries where (status='queued' and next_at<=now()) or (status='leased' and lease_until<=now()) order by next_at,id limit greatest(1,least(coalesce(p_limit,5),10)) for update skip locked loop
 select * into h from public.integration_hooks where tenant_id=d.tenant_id and id=d.hook_id;
 if not found or not h.enabled or h.version<>d.hook_version or not private.integration_actor(h.tenant_id,h.owner_id,'settings.manage',h.branch_id) or not private.integration_actor(h.tenant_id,h.owner_id,'appointment.view',h.branch_id) then
 update public.integration_deliveries set status='cancelled',error_code='access_or_configuration_changed',finished_at=now() where id=d.id;continue;end if;
 if d.attempts>=5 then update public.integration_deliveries set status='failed',error_code='attempts_exhausted',finished_at=now() where id=d.id;continue;end if;
 lease:=gen_random_uuid();
 update public.integration_deliveries set status='leased',attempts=attempts+1,lease_id=lease,lease_until=now()+interval '120 seconds' where id=d.id;
 result:=result||jsonb_build_array(jsonb_build_object('id',d.id,'lease',lease,'hook_id',h.id,'signing_version',h.signing_version,'destination',h.destination,'payload',d.payload));
 end loop;return result;
end $$;
revoke all on function public.integration_claim(int) from public,anon,authenticated;
grant execute on function public.integration_claim(int) to service_role;
create function public.integration_finish(p_id uuid,p_lease uuid,p_http_status int,p_error text,p_retry boolean) returns boolean language plpgsql security definer set search_path='' as $$
declare d public.integration_deliveries%rowtype; ok boolean:=coalesce(p_http_status between 200 and 299,false);
begin
 select * into d from public.integration_deliveries where id=p_id and status='leased' and lease_id=p_lease for update;
 if not found then return false;end if;
 update public.integration_deliveries set status=case when ok then 'delivered' when p_retry and attempts<5 then 'queued' else 'failed' end,
 http_status=case when p_http_status between 100 and 599 then p_http_status end,error_code=case when ok then null else left(coalesce(p_error,'delivery_failed'),80) end,
 next_at=now()+make_interval(mins=>least(60, power(2,attempts)::int)),lease_id=null,lease_until=null,finished_at=case when ok or not coalesce(p_retry,false) or attempts>=5 then now() end where id=d.id;
 return true;
end $$;
revoke all on function public.integration_finish(uuid,uuid,int,text,boolean) from public,anon,authenticated;
grant execute on function public.integration_finish(uuid,uuid,int,text,boolean) to service_role;
