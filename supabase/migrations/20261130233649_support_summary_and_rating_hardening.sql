create or replace function public.support_command(p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; t uuid; v uuid; k public.support_tickets%rowtype; sla public.support_sla%rowtype; prior public.support_requests%rowtype; admin boolean:=private.support_admin(); agent boolean:=private.support_agent(); staff_side boolean; tenant_side boolean; msg text; a uuid; pr text; st text; hidden boolean; article public.support_articles%rowtype;
begin
 if not private.support_identity() or not private.mfa_satisfied() then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>85000 then raise exception 'invalid_request';end if;
 perform pg_advisory_xact_lock(hashtextextended('support:'||u::text||':'||p_request_id::text,0));
 select * into prior from public.support_requests where actor_id=u and request_id=p_request_id;
 if found then if prior.fingerprint<>encode(extensions.digest(p_payload::text,'sha256'),'hex') then raise exception 'idempotency_conflict';end if;return prior.result;end if;
 if not private.rate_limit_hit('support.command:'||u::text,120,3600) then raise exception 'rate_limited';end if;
 if op='create' then
 select tenant_id into t from public.support_business(p_payload->>'slug');
 if t is null then raise exception 'forbidden' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('support.create:'||t::text,0));
 if (select count(*) from public.support_tickets where tenant_id=t and requester_id=u and status in ('open','in_progress','waiting_customer'))>=20 then raise exception 'ticket_limit';end if;
 if not private.rate_limit_hit('support.create:'||u::text,10,3600) then raise exception 'rate_limited';end if;
 select * into sla from public.support_sla where priority=p_payload->>'priority';
 if not found then raise exception 'invalid_priority';end if;
 insert into public.support_tickets(tenant_id,requester_id,subject,category,priority,response_minutes,resolution_minutes,response_due_at,resolution_due_at)
 values(t,u,btrim(p_payload->>'subject'),p_payload->>'category',sla.priority,sla.response_minutes,sla.resolution_minutes,now()+make_interval(mins=>sla.response_minutes),now()+make_interval(mins=>sla.resolution_minutes)) returning id into v;
 insert into public.support_messages(tenant_id,ticket_id,author_id,author_type,body) values(t,v,u,'requester',btrim(p_payload->>'body'));
 perform private.support_event(t,v,'created','{}');
 elsif op in ('agent_save','sla_save','article_save','article_status') then
 if not admin then raise exception 'forbidden' using errcode='42501';end if;
 if op='agent_save' then
 a:=(p_payload->>'userId')::uuid;
 if not exists(select 1 from auth.users au where au.id=a and (au.banned_until is null or au.banned_until<=now()) and exists(select 1 from auth.mfa_factors f where f.user_id=a and f.status='verified')) and (p_payload->>'active')::boolean then raise exception 'agent_needs_mfa';end if;
 insert into public.support_agents(user_id,display_name,active,granted_by) values(a,btrim(p_payload->>'name'),(p_payload->>'active')::boolean,u)
 on conflict(user_id) do update set display_name=excluded.display_name,active=excluded.active,granted_by=u,updated_at=now();
 v:=a;
 elsif op='sla_save' then
 update public.support_sla set response_minutes=(p_payload->>'responseMinutes')::int,resolution_minutes=(p_payload->>'resolutionMinutes')::int,version=version+1 where priority=p_payload->>'priority' and version=(p_payload->>'version')::int;
 if not found then raise exception 'stale_sla';end if;v:=p_request_id;
 elsif op='article_save' then
 if nullif(p_payload->>'articleId','') is null then
 insert into public.support_articles(title,category,body,updated_by) values(btrim(p_payload->>'title'),p_payload->>'category',btrim(p_payload->>'body'),u) returning id into v;
 else
 update public.support_articles set title=btrim(p_payload->>'title'),category=p_payload->>'category',body=btrim(p_payload->>'body'),status='draft',version=version+1,updated_by=u,updated_at=now() where id=(p_payload->>'articleId')::uuid and version=(p_payload->>'version')::int returning id into v;
 if not found then raise exception 'stale_article';end if;
 end if;
 else
 st:=p_payload->>'status';if st is null or st not in ('draft','published','archived') then raise exception 'invalid_status';end if;
 update public.support_articles set status=st,version=version+1,updated_by=u,updated_at=now() where id=(p_payload->>'articleId')::uuid and version=(p_payload->>'version')::int returning id into v;
 if not found then raise exception 'stale_article';end if;
 end if;
 perform private.log_audit_event('support.'||op,null,'support_configuration',v::text,'success','{}',null,'platform_admin');
 else
 select * into k from public.support_tickets where id=(p_payload->>'ticketId')::uuid for update;
 if not found then raise exception 'forbidden' using errcode='42501';end if;
 t:=k.tenant_id;v:=k.id;
 tenant_side:=private.support_member(t) and (k.requester_id=u or private.support_manager(t));
 staff_side:=admin or (agent and coalesce(k.assignee_id=u,false));
 if p_payload->>'side'='tenant' then staff_side:=false;elsif p_payload->>'side'='staff' then tenant_side:=false;else raise exception 'invalid_side';end if;
 if op='claim' then
 if not agent or p_payload->>'side' is distinct from 'staff' or k.assignee_id is not null or k.status in ('resolved','closed') then raise exception 'forbidden' using errcode='42501';end if;
 staff_side:=true;
 elsif not staff_side and not tenant_side then raise exception 'forbidden' using errcode='42501';end if;
 if k.version is distinct from (p_payload->>'version')::int then raise exception 'stale_ticket';end if;
 if op='reply' then
 hidden:=coalesce((p_payload->>'internal')::boolean,false);
 if hidden and not staff_side then raise exception 'forbidden' using errcode='42501';end if;
 if k.status in ('resolved','closed') then raise exception 'reopen_first';end if;
 msg:=btrim(p_payload->>'body');
 insert into public.support_messages(tenant_id,ticket_id,author_id,author_type,internal,body) values(t,v,u,case when staff_side then 'support' else 'requester' end,hidden,msg);
 if staff_side and not hidden then
 update public.support_tickets set first_response_at=coalesce(first_response_at,now()),response_breached_at=case when first_response_at is null and now()>response_due_at then coalesce(response_breached_at,now()) else response_breached_at end,status=case when status='open' then 'in_progress' else status end where id=v;
 elsif not staff_side and k.status='waiting_customer' then update public.support_tickets set status='in_progress' where id=v;end if;
 perform private.support_event(t,v,case when hidden then 'internal_note' else 'reply' end,'{}',hidden);
 elsif op in ('assign','claim') then
 if op='assign' and (not admin or not staff_side) then raise exception 'forbidden' using errcode='42501';end if;
 a:=case when op='claim' then u else nullif(p_payload->>'assigneeId','')::uuid end;
 if a is not null and not exists(select 1 from public.support_agents sa join auth.users au on au.id=sa.user_id where sa.user_id=a and sa.active and (au.banned_until is null or au.banned_until<=now()) and exists(select 1 from auth.mfa_factors f where f.user_id=a and f.status='verified')) then raise exception 'invalid_agent';end if;
 update public.support_tickets set assignee_id=a,status=case when status='open' and a is not null then 'in_progress' else status end where id=v;
 perform private.support_event(t,v,'assigned','{}');
 elsif op='priority' then
 if not staff_side or k.status in ('resolved','closed') then raise exception 'forbidden' using errcode='42501';end if;
 select * into sla from public.support_sla where priority=p_payload->>'priority';if not found then raise exception 'invalid_priority';end if;
 -- Never extend an existing deadline by lowering priority.
 update public.support_tickets set priority=sla.priority,response_minutes=least(response_minutes,sla.response_minutes),resolution_minutes=least(resolution_minutes,sla.resolution_minutes),response_due_at=least(response_due_at,created_at+make_interval(mins=>sla.response_minutes)),resolution_due_at=least(resolution_due_at,created_at+make_interval(mins=>sla.resolution_minutes)) where id=v;
 perform private.support_event(t,v,'priority_changed',jsonb_build_object('priority',sla.priority));
 elsif op='status' then
 st:=p_payload->>'status';
 if not staff_side or st is null or not ((k.status in ('open','in_progress','waiting_customer') and st in ('in_progress','waiting_customer','resolved')) or (k.status='resolved' and st='closed')) then raise exception 'invalid_transition';end if;
 if st='resolved' and k.first_response_at is null then raise exception 'reply_before_resolution';end if;
 update public.support_tickets set status=st,resolved_at=case when st='resolved' then now() else resolved_at end,closed_at=case when st='closed' then now() else closed_at end,
 resolution_breached_at=case when st='resolved' and now()>resolution_due_at then coalesce(resolution_breached_at,now()) else resolution_breached_at end where id=v;
 perform private.support_event(t,v,'status_changed',jsonb_build_object('status',st));
 elsif op='reopen' then
 if not tenant_side or k.status not in ('resolved','closed') or k.resolved_at<now()-interval '7 days' or k.rated_at is not null then raise exception 'reopen_unavailable';end if;
 update public.support_tickets set status='in_progress',resolved_at=null,closed_at=null,resolution_due_at=now()+make_interval(mins=>k.resolution_minutes),resolution_breached_at=null,escalated_at=null where id=v;
 perform private.support_event(t,v,'reopened','{}');
 elsif op='rate' then
 if (p_payload->>'rating')::int is null or (p_payload->>'rating')::int not between 1 and 5 then raise exception 'invalid_rating';end if;
 if not tenant_side or k.requester_id<>u or k.status not in ('resolved','closed') or k.rated_at is not null then raise exception 'rating_unavailable';end if;
 update public.support_tickets set rating=(p_payload->>'rating')::int,rating_comment=btrim(coalesce(p_payload->>'comment','')),rated_at=now() where id=v;
 perform private.support_event(t,v,'rated','{}');
 elsif op='escalate' then
 if not staff_side or k.status in ('resolved','closed') then raise exception 'forbidden' using errcode='42501';end if;
 update public.support_tickets set escalated_at=coalesce(escalated_at,now()) where id=v;
 perform private.support_event(t,v,'escalated','{}');
 else raise exception 'invalid_operation';end if;
 update public.support_tickets set version=version+1,updated_at=now() where id=v;
 end if;
 insert into public.support_requests values(u,p_request_id,encode(extensions.digest(p_payload::text,'sha256'),'hex'),v);
 return v;
end $$;
revoke all on function public.support_command(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.support_command(uuid,jsonb) to authenticated;

create or replace function public.support_summary(p_tenant_id uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;
begin
 if p_tenant_id is null then if not (private.support_admin() or private.support_agent()) then raise exception 'forbidden' using errcode='42501';end if;
 elsif not private.support_member(p_tenant_id) then raise exception 'forbidden' using errcode='42501';end if;
 select jsonb_build_object('total',count(*),'open',count(*) filter(where status in ('open','in_progress','waiting_customer')),'unassigned',count(*) filter(where assignee_id is null and status in ('open','in_progress','waiting_customer')),'escalated',count(*) filter(where escalated_at is not null and status in ('open','in_progress','waiting_customer')),'resolved',count(*) filter(where status in ('resolved','closed')),'response_breached',count(*) filter(where response_breached_at is not null),'resolution_breached',count(*) filter(where resolution_breached_at is not null),'average_rating',avg(rating),'ratings',count(rating),'avg_response_minutes',avg(extract(epoch from(first_response_at-created_at))/60),'avg_resolution_minutes',avg(extract(epoch from(resolved_at-created_at))/60))
 into r from public.support_tickets where (p_tenant_id is null or tenant_id=p_tenant_id) and (case when p_tenant_id is null then private.support_admin() or (private.support_agent() and (assignee_id=auth.uid() or assignee_id is null)) else private.support_member(tenant_id) and (requester_id=auth.uid() or private.support_manager(tenant_id)) end);
 return r;
end $$;
revoke all on function public.support_summary(uuid) from public,anon,authenticated;
grant execute on function public.support_summary(uuid) to authenticated;

-- Bounded identity labels only for tickets already visible in the helpdesk.
create function public.support_ticket_labels(p_ids uuid[]) returns table(ticket_id uuid,business_name text,agent_name text)
language plpgsql stable security definer set search_path='' as $$
begin
 if p_ids is null or cardinality(p_ids)>30 or not private.support_identity() or not private.mfa_satisfied() then raise exception 'forbidden' using errcode='42501';end if;
 return query select k.id,t.name,a.display_name from public.support_tickets k join public.tenants t on t.id=k.tenant_id left join public.support_agents a on a.user_id=k.assignee_id where k.id=any(p_ids) and private.support_ticket_access(k.tenant_id,k.requester_id,k.assignee_id,false);
end $$;
revoke all on function public.support_ticket_labels(uuid[]) from public,anon,authenticated;
grant execute on function public.support_ticket_labels(uuid[]) to authenticated;
