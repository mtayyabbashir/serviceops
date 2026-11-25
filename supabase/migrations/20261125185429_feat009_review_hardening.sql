-- FEAT-009 Stage 8 review hardening (docs/features/FEAT-009/VERIFICATION.md).
--  m1: paging uses the (tenant_id, id desc) index: two RETURN QUERY branches with plain `order by id`.
--  m3: category prefixes are matched with starts_with() (no LIKE wildcards: `_` is literal).
--  nit: the export audit entry no longer stores the raw free-text search, only its length.
-- Signatures, grants and security mode are unchanged (CREATE OR REPLACE keeps the ACLs).

create or replace function public.audit_events_search(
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
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Karachi';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Karachi';
  v_limit integer := least(greatest(coalesce(p_limit, 51), 1), 10001);
begin
  if p_tenant_id is null then
    raise exception 'tenant_required' using errcode = 'P0001';
  end if;
  if p_action_prefixes is not null
     and (cardinality(p_action_prefixes) > 20
          or exists (select 1 from unnest(p_action_prefixes) x where x is null or x !~ '^[a-z_]+(\.[a-z_]+)*\.$')) then
    raise exception 'invalid_filter' using errcode = 'P0001';
  end if;
  if (v_query is not null and length(v_query) > 100)
     or (p_query_actions is not null and cardinality(p_query_actions) > 200)
     or (p_outcome is not null and p_outcome not in ('success', 'denied', 'failure'))
     or (p_actor_type is not null and p_actor_type not in ('user', 'system', 'platform_admin'))
     or (p_from is not null and p_to is not null and p_to < p_from)
     or (p_before_id is not null and p_after_id is not null) then
    raise exception 'invalid_filter' using errcode = 'P0001';
  end if;

  if p_after_id is null then
    return query
    select e.id, e.occurred_at, e.actor_user_id, e.actor_type, e.action, e.resource_type, e.resource_id,
           e.outcome, e.request_id, e.ip, e.metadata
      from public.audit_events e
     where e.tenant_id = p_tenant_id
       and (p_before_id is null or e.id < p_before_id)
       and (p_from is null or e.occurred_at >= v_from)
       and (p_to is null or e.occurred_at < v_to)
       and (p_action_prefixes is null or exists (select 1 from unnest(p_action_prefixes) x where starts_with(e.action, x)))
       and (p_outcome is null or e.outcome = p_outcome)
       and (p_actor_type is null or e.actor_type = p_actor_type)
       and (p_actor_user_id is null or e.actor_user_id = p_actor_user_id)
       and (v_query is null
            or position(v_query in e.action) > 0
            or position(v_query in lower(coalesce(e.resource_type, ''))) > 0
            or position(v_query in lower(coalesce(e.resource_id, ''))) > 0
            or e.action = any (coalesce(p_query_actions, '{}')))
     order by e.id desc
     limit v_limit;
  else
    return query
    select e.id, e.occurred_at, e.actor_user_id, e.actor_type, e.action, e.resource_type, e.resource_id,
           e.outcome, e.request_id, e.ip, e.metadata
      from public.audit_events e
     where e.tenant_id = p_tenant_id
       and e.id > p_after_id
       and (p_from is null or e.occurred_at >= v_from)
       and (p_to is null or e.occurred_at < v_to)
       and (p_action_prefixes is null or exists (select 1 from unnest(p_action_prefixes) x where starts_with(e.action, x)))
       and (p_outcome is null or e.outcome = p_outcome)
       and (p_actor_type is null or e.actor_type = p_actor_type)
       and (p_actor_user_id is null or e.actor_user_id = p_actor_user_id)
       and (v_query is null
            or position(v_query in e.action) > 0
            or position(v_query in lower(coalesce(e.resource_type, ''))) > 0
            or position(v_query in lower(coalesce(e.resource_id, ''))) > 0
            or e.action = any (coalesce(p_query_actions, '{}')))
     order by e.id asc
     limit v_limit;
  end if;
end;
$$;

create or replace function public.export_audit_events(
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
        'actor_type', p_actor_type, 'actor_user_id', p_actor_user_id,
        'query_length', length(nullif(btrim(p_query), ''))))));
  return v_rows;
end;
$$;
