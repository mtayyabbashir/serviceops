-- Support is a separate security boundary. No support grant confers operational tenant access.
create table public.support_agents(
 user_id uuid primary key references auth.users(id), display_name text not null check(length(btrim(display_name)) between 2 and 100),
 active boolean not null default true, granted_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
create table public.support_sla(
 priority text primary key check(priority in ('low','medium','high','urgent')),
 response_minutes int not null check(response_minutes between 5 and 10080),
 resolution_minutes int not null check(resolution_minutes between response_minutes and 43200),
 version int not null default 1
);
insert into public.support_sla values ('low',1440,10080,1),('medium',480,4320,1),('high',120,1440,1),('urgent',30,240,1);
create table public.support_tickets(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 requester_id uuid not null references auth.users(id), subject text not null check(length(btrim(subject)) between 3 and 160),
 category text not null check(category in ('technical','billing','account','feature_request','general')),
 priority text not null references public.support_sla(priority),
 status text not null default 'open' check(status in ('open','in_progress','waiting_customer','resolved','closed')),
 assignee_id uuid references public.support_agents(user_id), version int not null default 1,
 response_minutes int not null, resolution_minutes int not null,
 response_due_at timestamptz not null, resolution_due_at timestamptz not null,
 first_response_at timestamptz, resolved_at timestamptz, closed_at timestamptz,
 response_breached_at timestamptz, resolution_breached_at timestamptz, escalated_at timestamptz,
 rating int check(rating between 1 and 5), rating_comment text check(length(rating_comment)<=500), rated_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(tenant_id,id)
);
create table public.support_messages(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null, ticket_id uuid not null,
 author_id uuid not null references auth.users(id), author_type text not null check(author_type in ('requester','support')),
 internal boolean not null default false, body text not null check(length(btrim(body)) between 1 and 5000),
 created_at timestamptz not null default now(),
 foreign key(tenant_id,ticket_id) references public.support_tickets(tenant_id,id), check(not internal or author_type='support')
);
create table public.support_events(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null, ticket_id uuid not null,
 actor_id uuid references auth.users(id), action text not null, details jsonb not null default '{}', internal boolean not null default false,
 created_at timestamptz not null default now(), foreign key(tenant_id,ticket_id) references public.support_tickets(tenant_id,id)
);
create table public.support_articles(
 id uuid primary key default gen_random_uuid(), title text not null check(length(btrim(title)) between 3 and 160),
 category text not null check(category in ('technical','billing','account','feature_request','general')),
 body text not null check(length(btrim(body)) between 1 and 20000),
 status text not null default 'draft' check(status in ('draft','published','archived')),
 version int not null default 1, updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
create table public.support_requests(
 actor_id uuid not null references auth.users(id), request_id uuid not null, fingerprint text not null, result uuid not null,
 primary key(actor_id,request_id)
);
create index support_ticket_tenant_idx on public.support_tickets(tenant_id,updated_at desc);
create index support_ticket_queue_idx on public.support_tickets(status,assignee_id,updated_at desc);
create index support_response_due_idx on public.support_tickets(response_due_at) where first_response_at is null and response_breached_at is null and status in ('open','in_progress','waiting_customer');
create index support_resolution_due_idx on public.support_tickets(resolution_due_at) where resolution_breached_at is null and status in ('open','in_progress','waiting_customer');
create index support_message_ticket_idx on public.support_messages(ticket_id,created_at,id);
create index support_event_ticket_idx on public.support_events(ticket_id,created_at,id);
do $$ declare t text; begin foreach t in array array['support_agents','support_sla','support_tickets','support_messages','support_events','support_articles','support_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop;end $$;
create function private.support_identity() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()));
$$;
revoke all on function private.support_identity() from public,anon,authenticated;
create function private.support_admin() returns boolean language sql stable security definer set search_path='' as $$
 select private.support_identity() and private.is_platform_admin();
$$;
revoke all on function private.support_admin() from public,anon,authenticated;
grant execute on function private.support_admin() to authenticated;
create function private.support_agent() returns boolean language sql stable security definer set search_path='' as $$
 select private.support_identity() and private.session_aal()='aal2' and private.has_verified_factor() and exists(select 1 from public.support_agents where user_id=auth.uid() and active);
$$;
revoke all on function private.support_agent() from public,anon,authenticated;
grant execute on function private.support_agent() to authenticated;
-- Membership check deliberately allows suspended businesses to ask for help; never opens their operations.
create function private.support_member(t uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.support_identity() and private.mfa_satisfied() and exists(select 1 from public.memberships m join public.tenants te on te.id=m.tenant_id and te.status<>'closed' where m.tenant_id=t and m.user_id=auth.uid() and m.status='active');
$$;
revoke all on function private.support_member(uuid) from public,anon,authenticated;
grant execute on function private.support_member(uuid) to authenticated;
create function private.support_manager(t uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.support_member(t) and private.session_aal()='aal2' and private.has_verified_factor() and exists(
 select 1 from public.memberships m join public.membership_roles mr on mr.tenant_id=m.tenant_id and mr.membership_id=m.id and mr.branch_id is null
 join public.roles r on r.id=mr.role_id and r.status='active' and r.scope='organization' and (r.tenant_id is null or r.tenant_id=m.tenant_id)
 join public.role_permissions rp on rp.role_id=r.id and rp.permission_code='settings.manage'
 where m.tenant_id=t and m.user_id=auth.uid() and m.status='active');
$$;
revoke all on function private.support_manager(uuid) from public,anon,authenticated;
create function private.support_ticket_access(t uuid, requester uuid, assignee uuid, staff_only boolean default false) returns boolean language sql stable security definer set search_path='' as $$
 select private.support_admin() or (private.support_agent() and (assignee=auth.uid() or (assignee is null and not staff_only))) or (not staff_only and private.support_member(t) and (requester=auth.uid() or private.support_manager(t)));
$$;
revoke all on function private.support_ticket_access(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.support_ticket_access(uuid,uuid,uuid,boolean) to authenticated;
create function private.support_child_access(t uuid, ticket uuid, staff_only boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.support_tickets s where s.tenant_id=t and s.id=ticket and private.support_ticket_access(s.tenant_id,s.requester_id,s.assignee_id,staff_only));
$$;
revoke all on function private.support_child_access(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.support_child_access(uuid,uuid,boolean) to authenticated;
create function private.support_article_reader() returns boolean language sql stable security definer set search_path='' as $$
 select private.support_admin() or private.support_agent() or (private.support_identity() and private.mfa_satisfied() and exists(select 1 from public.memberships m join public.tenants t on t.id=m.tenant_id and t.status<>'closed' where m.user_id=auth.uid() and m.status='active'));
$$;
revoke all on function private.support_article_reader() from public,anon,authenticated;
grant execute on function private.support_article_reader() to authenticated;
grant select on public.support_agents,public.support_sla,public.support_tickets,public.support_messages,public.support_events,public.support_articles to authenticated;
create policy support_agents_read on public.support_agents for select to authenticated using(private.support_admin() or (private.support_agent() and user_id=auth.uid()));
create policy support_sla_read on public.support_sla for select to authenticated using(private.support_admin() or private.support_agent());
create policy support_ticket_read on public.support_tickets for select to authenticated using(private.support_ticket_access(tenant_id,requester_id,assignee_id,false));
create policy support_message_read on public.support_messages for select to authenticated using(private.support_child_access(tenant_id,ticket_id,internal));
create policy support_event_read on public.support_events for select to authenticated using(private.support_child_access(tenant_id,ticket_id,internal));
create policy support_articles_read on public.support_articles for select to authenticated using(private.support_admin() or (status='published' and private.support_article_reader()));
create function public.support_access() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('admin',private.support_admin(),'agent',private.support_agent(),'member',private.support_article_reader());
$$;
revoke all on function public.support_access() from public,anon,authenticated;
grant execute on function public.support_access() to authenticated;
create function public.support_business(p_slug text) returns table(tenant_id uuid,name text) language sql stable security definer set search_path='' as $$
 select t.id,t.name from public.tenants t where t.slug=p_slug and private.support_member(t.id);
$$;
revoke all on function public.support_business(text) from public,anon,authenticated;
grant execute on function public.support_business(text) to authenticated;
create function private.support_event(t uuid,ticket uuid,op text,detail jsonb,hidden boolean default false) returns void language plpgsql security definer set search_path='' as $$
begin
 insert into public.support_events(tenant_id,ticket_id,actor_id,action,details,internal) values(t,ticket,auth.uid(),op,detail,hidden);
 perform private.log_audit_event('support.'||op,t,'support_ticket',ticket::text,'success','{}');
end $$;
revoke all on function private.support_event(uuid,uuid,text,jsonb,boolean) from public,anon,authenticated;
create function public.support_command(p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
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
 st:=p_payload->>'status';if st not in ('draft','published','archived') then raise exception 'invalid_status';end if;
 update public.support_articles set status=st,version=version+1,updated_by=u,updated_at=now() where id=(p_payload->>'articleId')::uuid and version=(p_payload->>'version')::int returning id into v;
 if not found then raise exception 'stale_article';end if;
 end if;
 perform private.log_audit_event('support.'||op,null,'support_configuration',v::text,'success','{}',null,'platform_admin');
 else
 select * into k from public.support_tickets where id=(p_payload->>'ticketId')::uuid for update;
 if not found then raise exception 'forbidden' using errcode='42501';end if;
 t:=k.tenant_id;v:=k.id;
 tenant_side:=private.support_member(t) and (k.requester_id=u or private.support_manager(t));
 staff_side:=admin or (agent and k.assignee_id=u);
 if p_payload->>'side'='tenant' then staff_side:=false;elsif p_payload->>'side'='staff' then tenant_side:=false;else raise exception 'invalid_side';end if;
 if op='claim' then
 if not agent or p_payload->>'side'<>'staff' or k.assignee_id is not null or k.status in ('resolved','closed') then raise exception 'forbidden' using errcode='42501';end if;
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
 if op='assign' and not admin then raise exception 'forbidden' using errcode='42501';end if;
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
 if not staff_side or not ((k.status in ('open','in_progress','waiting_customer') and st in ('in_progress','waiting_customer','resolved')) or (k.status='resolved' and st='closed')) then raise exception 'invalid_transition';end if;
 if st='resolved' and k.first_response_at is null then raise exception 'reply_before_resolution';end if;
 update public.support_tickets set status=st,resolved_at=case when st='resolved' then now() else resolved_at end,closed_at=case when st='closed' then now() else closed_at end,
 resolution_breached_at=case when st='resolved' and now()>resolution_due_at then coalesce(resolution_breached_at,now()) else resolution_breached_at end where id=v;
 perform private.support_event(t,v,'status_changed',jsonb_build_object('status',st));
 elsif op='reopen' then
 if not tenant_side or k.status not in ('resolved','closed') or k.resolved_at<now()-interval '7 days' or k.rated_at is not null then raise exception 'reopen_unavailable';end if;
 update public.support_tickets set status='in_progress',resolved_at=null,closed_at=null,resolution_due_at=now()+make_interval(mins=>k.resolution_minutes),resolution_breached_at=null,escalated_at=null where id=v;
 perform private.support_event(t,v,'reopened','{}');
 elsif op='rate' then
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
create function public.support_summary(p_tenant_id uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r jsonb;
begin
 if p_tenant_id is null then if not (private.support_admin() or private.support_agent()) then raise exception 'forbidden' using errcode='42501';end if;
 elsif not private.support_member(p_tenant_id) then raise exception 'forbidden' using errcode='42501';end if;
 select jsonb_build_object('total',count(*),'open',count(*) filter(where status in ('open','in_progress','waiting_customer')),'unassigned',count(*) filter(where assignee_id is null and status in ('open','in_progress','waiting_customer')),'escalated',count(*) filter(where escalated_at is not null and status in ('open','in_progress','waiting_customer')),'resolved',count(*) filter(where status in ('resolved','closed')),'response_breached',count(*) filter(where response_breached_at is not null),'resolution_breached',count(*) filter(where resolution_breached_at is not null),'average_rating',avg(rating),'ratings',count(rating),'avg_response_minutes',avg(extract(epoch from(first_response_at-created_at))/60),'avg_resolution_minutes',avg(extract(epoch from(resolved_at-created_at))/60))
 into r from public.support_tickets where (p_tenant_id is null or tenant_id=p_tenant_id) and private.support_ticket_access(tenant_id,requester_id,assignee_id,false);
 return r;
end $$;
revoke all on function public.support_summary(uuid) from public,anon,authenticated;
grant execute on function public.support_summary(uuid) to authenticated;
create function public.support_tick(p_limit int default 100) returns int language plpgsql security definer set search_path='' as $$
declare k public.support_tickets%rowtype;n int:=0;rb boolean;sb boolean;
begin
 for k in select * from public.support_tickets where status in ('open','in_progress','waiting_customer') and ((first_response_at is null and response_breached_at is null and response_due_at<=now()) or (resolution_breached_at is null and resolution_due_at<=now())) order by least(response_due_at,resolution_due_at),id limit greatest(1,least(coalesce(p_limit,100),200)) for update skip locked loop
 rb:=k.first_response_at is null and k.response_breached_at is null and k.response_due_at<=now();sb:=k.resolution_breached_at is null and k.resolution_due_at<=now();
 update public.support_tickets set response_breached_at=case when rb then now() else response_breached_at end,resolution_breached_at=case when sb then now() else resolution_breached_at end,escalated_at=coalesce(escalated_at,now()),version=version+1,updated_at=now() where id=k.id;
 if rb then perform private.support_event(k.tenant_id,k.id,'response_sla_breached','{}');end if;
 if sb then perform private.support_event(k.tenant_id,k.id,'resolution_sla_breached','{}');end if;
 n:=n+1;
 end loop;return n;
end $$;
revoke all on function public.support_tick(int) from public,anon,authenticated;
grant execute on function public.support_tick(int) to service_role;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('serviceops-support-sla','*/5 * * * *','select public.support_tick(100)');
