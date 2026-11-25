-- FEAT-009: Activity & audit log viewer (docs/features/FEAT-009/TSD.md).
--
-- No policy changes: public.audit_events stays readable only through `audit_events_select`
-- (audit.view holders of the tenant, which under D-07 requires an aal2 session because audit.view is
-- high-privilege) plus the restrictive `audit_events_mfa_satisfied` policy.
--
--  * public.audit_events_search: SECURITY INVOKER (RLS applies) filtered, keyset-paginated list.
--  * public.audit_actor_names:   SECURITY DEFINER; display names of the tenant's members only, and only
--                                for callers holding audit.view in that tenant.
--  * public.export_audit_events: SECURITY DEFINER; checks audit.view, rate-limits, reads at most
--                                10,001 rows of the tenant and records `audit.exported` in the SAME
--                                transaction, so an export can never happen without its audit entry.

-- Keyset pagination on (tenant_id, id): the list is ordered by id (identity, monotonic with time).
create index audit_events_tenant_id_idx on public.audit_events (tenant_id, id desc);

-- List -------------------------------------------------------------------------------------------
-- Dates are calendar days in Asia/Karachi (BR: business time zone); p_to is inclusive.
-- p_action_prefixes: category prefixes such as 'role.' (validated format; matched with LIKE prefix%).
-- p_query: case-insensitive substring of action / resource type / resource id (position(), so no
-- LIKE wildcards from user input); p_query_actions: action codes whose human label matched p_query.
create function public.audit_events_search(
  p_tenant_id uuid,
  p_from date default null,
  p_to date default null,
  p_action_prefixes text[] default null,
  p_outcome text default null,
  p_actor_type text default null,
  p_actor_user_id uuid default null,
  p_query text default null,
  p_query_actions text[] default null,
  p_before_id bigint default null,
  p_after_id bigint default null,
  p_limit integer default 51
)
returns table (
  id bigint, occurred_at timestamptz, actor_user_id uuid, actor_type text, action text,
  resource_type text, resource_id text, outcome text, request_id text, ip inet, metadata jsonb
)
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_query text := nullif(lower(btrim(p_query)), '');
  v_patterns text[];
begin
  if p_tenant_id is null then
    raise exception 'tenant_required' using errcode = 'P0001';
  end if;
  if p_action_prefixes is not null then
    if cardinality(p_action_prefixes) > 20
       or exists (select 1 from unnest(p_action_prefixes) x where x is null or x !~ '^[a-z_]+(\.[a-z_]+)*\.$') then
      raise exception 'invalid_filter' using errcode = 'P0001';
    end if;
    select array_agg(x || '%') into v_patterns from unnest(p_action_prefixes) x;
  end if;
  if (v_query is not null and length(v_query) > 100)
     or (p_query_actions is not null and cardinality(p_query_actions) > 200)
     or (p_outcome is not null and p_outcome not in ('success', 'denied', 'failure'))
     or (p_actor_type is not null and p_actor_type not in ('user', 'system', 'platform_admin'))
     or (p_from is not null and p_to is not null and p_to < p_from)
     or (p_before_id is not null and p_after_id is not null) then
    raise exception 'invalid_filter' using errcode = 'P0001';
  end if;

  return query
  select e.id, e.occurred_at, e.actor_user_id, e.actor_type, e.action, e.resource_type, e.resource_id,
         e.outcome, e.request_id, e.ip, e.metadata
    from public.audit_events e
   where e.tenant_id = p_tenant_id
     and (p_from is null or e.occurred_at >= (p_from::timestamp at time zone 'Asia/Karachi'))
     and (p_to is null or e.occurred_at < ((p_to + 1)::timestamp at time zone 'Asia/Karachi'))
     and (v_patterns is null or e.action like any (v_patterns))
     and (p_outcome is null or e.outcome = p_outcome)
     and (p_actor_type is null or e.actor_type = p_actor_type)
     and (p_actor_user_id is null or e.actor_user_id = p_actor_user_id)
     and (v_query is null
          or position(v_query in e.action) > 0
          or position(v_query in lower(coalesce(e.resource_type, ''))) > 0
          or position(v_query in lower(coalesce(e.resource_id, ''))) > 0
          or e.action = any (coalesce(p_query_actions, '{}')))
     and (p_before_id is null or e.id < p_before_id)
     and (p_after_id is null or e.id > p_after_id)
   order by case when p_after_id is null then -e.id else e.id end
   limit least(greatest(coalesce(p_limit, 51), 1), 10001);
end;
$$;
comment on function public.audit_events_search(uuid, date, date, text[], text, text, uuid, text, text[], bigint, bigint, integer) is
  'SECURITY INVOKER (FEAT-009): RLS on audit_events decides what the caller sees (audit.view, aal2 under D-07).';
revoke all on function public.audit_events_search(uuid, date, date, text[], text, text, uuid, text, text[], bigint, bigint, integer) from public, anon;
grant execute on function public.audit_events_search(uuid, date, date, text[], text, text, uuid, text, text[], bigint, bigint, integer) to authenticated;

-- Actor names ------------------------------------------------------------------------------------
-- SECURITY DEFINER because profiles of other members are not readable with audit.view alone. Returns
-- names ONLY of people who have (or had: any membership status) a membership in p_tenant_id, and only
-- when the caller holds audit.view there (has_permission enforces MFA and D-07). No emails.
create function public.audit_actor_names(p_tenant_id uuid, p_user_ids uuid[] default null)
returns table (user_id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id,
         coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Unnamed member')
    from public.memberships m
    left join public.profiles p on p.id = m.user_id
   where m.tenant_id = p_tenant_id
     and private.has_permission(p_tenant_id, 'audit.view')
     and (p_user_ids is null or (cardinality(p_user_ids) <= 1000 and m.user_id = any (p_user_ids)))
   order by 2, 1;
$$;
comment on function public.audit_actor_names(uuid, uuid[]) is
  'SECURITY DEFINER (FEAT-009): display names of the tenant''s members for audit.view holders of that tenant only.';
revoke all on function public.audit_actor_names(uuid, uuid[]) from public, anon;
grant execute on function public.audit_actor_names(uuid, uuid[]) to authenticated;

-- Export -----------------------------------------------------------------------------------------
-- Returns ONE jsonb array (PostgREST max_rows does not cap a scalar) of at most 10,001 rows, newest
-- first; the caller writes at most 10,000 and reports truncation. Ten exports per user per hour.
create function public.export_audit_events(
  p_tenant_id uuid,
  p_from date default null,
  p_to date default null,
  p_action_prefixes text[] default null,
  p_outcome text default null,
  p_actor_type text default null,
  p_actor_user_id uuid default null,
  p_query text default null,
  p_query_actions text[] default null
)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rows jsonb;
  v_count integer;
begin
  if auth.uid() is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'audit.view') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('audit:export:' || auth.uid()::text, 10, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Runs as the owner (RLS bypassed): the tenant filter inside audit_events_search and the explicit
  -- permission check above are the authorization.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'occurred_at', s.occurred_at, 'actor_user_id', s.actor_user_id,
           'actor_type', s.actor_type, 'actor_name', n.display_name, 'action', s.action,
           'resource_type', s.resource_type, 'resource_id', s.resource_id, 'outcome', s.outcome,
           'request_id', s.request_id, 'ip', s.ip, 'metadata', s.metadata) order by s.id desc), '[]'::jsonb),
         count(*)
    into v_rows, v_count
    from public.audit_events_search(p_tenant_id, p_from, p_to, p_action_prefixes, p_outcome, p_actor_type,
                                    p_actor_user_id, p_query, p_query_actions, null, null, 10001) s
    left join lateral (
      select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Unnamed member') as display_name
        from public.memberships m
        left join public.profiles p on p.id = m.user_id
       where m.tenant_id = p_tenant_id and m.user_id = s.actor_user_id
       limit 1
    ) n on true;

  perform private.log_audit_event(
    'audit.exported', p_tenant_id, 'audit_log', null, 'success',
    jsonb_build_object(
      'format', 'csv',
      'row_count', least(v_count, 10000),
      'truncated', v_count > 10000,
      'filters', jsonb_strip_nulls(jsonb_build_object(
        'from', p_from, 'to', p_to, 'categories', p_action_prefixes, 'outcome', p_outcome,
        'actor_type', p_actor_type, 'actor_user_id', p_actor_user_id, 'query', p_query))));
  return v_rows;
end;
$$;
comment on function public.export_audit_events(uuid, date, date, text[], text, text, uuid, text, text[]) is
  'SECURITY DEFINER (FEAT-009): audit.view checked, 10/hour per user, max 10,001 rows, records audit.exported atomically.';
revoke all on function public.export_audit_events(uuid, date, date, text[], text, text, uuid, text, text[]) from public, anon;
grant execute on function public.export_audit_events(uuid, date, date, text[], text, text, uuid, text, text[]) to authenticated;
