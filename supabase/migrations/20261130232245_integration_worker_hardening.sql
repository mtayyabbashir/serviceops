create or replace function public.integration_command(p_tenant_id uuid,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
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
 scopes:=array(select distinct jsonb_array_elements_text(p_payload->'scopes') order by 1);
 exp:=(p_payload->>'expiresAt')::timestamptz;
 if exp is null or exp<=now() or exp>now()+interval '366 days' or cardinality(scopes) not between 1 and 3 then raise exception 'invalid_key'; end if;
 if not private.integration_actor(p_tenant_id,u,'settings.manage',b) then raise exception 'invalid_branch'; end if;
 foreach s in array scopes loop if private.integration_scope_permission(s) is null or not private.integration_actor(p_tenant_id,u,private.integration_scope_permission(s),b) then raise exception 'scope_denied'; end if; end loop;
 if op='key_rotate' then
 select * into k from public.integration_keys where tenant_id=p_tenant_id and id=(p_payload->>'id')::uuid and revoked_at is null for update;
 if not found then raise exception 'key_unavailable'; end if;
 if not (scopes @> k.scopes and scopes <@ k.scopes) or b is distinct from k.branch_id then raise exception 'rotation_scope_changed'; end if;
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
create or replace function public.integration_read(p_prefix text,p_hash text,p_scope text,p_after uuid default null,p_limit int default 50) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.integration_keys%rowtype; result jsonb; lim int:=greatest(1,least(coalesce(p_limit,50),100)); allowed boolean; day_now date:=(now() at time zone 'UTC')::date;
begin
 if p_prefix is null or p_hash is null or p_scope not in ('branches.read','services.read','appointments.read') then return jsonb_build_object('status',401); end if;
 select * into k from public.integration_keys where prefix=p_prefix and secret_hash=p_hash and revoked_at is null and expires_at>now() for update;
 if not found then return jsonb_build_object('status',401); end if;
 if not private.rate_limit_hit('integration.key:'||k.id::text,60,60) or not private.rate_limit_hit('integration.daily:'||k.id::text,5000,86400) then return jsonb_build_object('status',429); end if;
 allowed:=p_scope=any(k.scopes) and private.integration_actor(k.tenant_id,k.owner_id,'settings.manage',k.branch_id) and private.integration_actor(k.tenant_id,k.owner_id,private.integration_scope_permission(p_scope),k.branch_id);
 if not allowed then
 insert into public.integration_usage(tenant_id,key_id,day,endpoint,denied_count) values(k.tenant_id,k.id,day_now,p_scope,1) on conflict(key_id,day,endpoint) do update set denied_count=integration_usage.denied_count+1;
 return jsonb_build_object('status',403); end if;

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
create or replace function public.integration_claim(p_limit int default 5) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.integration_deliveries%rowtype; h public.integration_hooks%rowtype; result jsonb:='[]'; lease uuid;
begin
 for d in select * from public.integration_deliveries where (status='queued' and next_at<=now()) or (status='leased' and lease_until<=now()) order by next_at,id limit greatest(1,least(coalesce(p_limit,5),10)) for update skip locked loop
 select * into h from public.integration_hooks where tenant_id=d.tenant_id and id=d.hook_id;
 if not found or not h.enabled or h.version<>d.hook_version or not private.integration_actor(h.tenant_id,h.owner_id,'settings.manage',h.branch_id) or not private.integration_actor(h.tenant_id,h.owner_id,'appointment.view',h.branch_id) then
 update public.integration_deliveries set status='cancelled',error_code='access_or_configuration_changed',finished_at=now() where id=d.id;continue;end if;
 if d.attempts>=5 then update public.integration_deliveries set status='failed',error_code='attempts_exhausted',finished_at=now() where id=d.id;continue;end if;
 lease:=gen_random_uuid();
 update public.integration_deliveries set status='leased',attempts=attempts+1,lease_id=lease,lease_until=now()+interval '120 seconds' where id=d.id;
 result:=result||jsonb_build_array(jsonb_build_object('id',d.id,'tenant_id',d.tenant_id,'lease',lease,'hook_id',h.id,'signing_version',h.signing_version,'destination',h.destination,'payload',d.payload));
 end loop;return result;
end $$;
revoke all on function public.integration_claim(int) from public,anon,authenticated;
grant execute on function public.integration_claim(int) to service_role;

-- A lease is checked again immediately before the external call, so revocation/disable prevents future sends.
create function public.integration_send_allowed(p_id uuid,p_lease uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.integration_deliveries d join public.integration_hooks h on h.id=d.hook_id and h.tenant_id=d.tenant_id where d.id=p_id and d.lease_id=p_lease and d.status='leased' and d.lease_until>now() and h.enabled and h.version=d.hook_version and private.integration_actor(h.tenant_id,h.owner_id,'settings.manage',h.branch_id) and private.integration_actor(h.tenant_id,h.owner_id,'appointment.view',h.branch_id));
$$;
revoke all on function public.integration_send_allowed(uuid,uuid) from public,anon,authenticated;
grant execute on function public.integration_send_allowed(uuid,uuid) to service_role;
