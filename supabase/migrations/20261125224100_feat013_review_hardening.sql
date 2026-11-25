-- FEAT-013 Stage 8 hardening (independent review B1, M1, M2, m1-m4, nits; docs/features/FEAT-013/VERIFICATION.md).
-- Forward-only: the FEAT-013 migration is unchanged; functions are replaced here.
--  B1: minimal search no longer allows prefix phone search; a phone search needs the COMPLETE number
--      (exact match) and masks keep only the first four digits ("0300 *******"), so numbers can't be
--      rebuilt from prefix hits + last digits.
--  M1: export returns one jsonb value (set-returning RPCs are cut to PostgREST max_rows = 1000).
--  M2: duplicate answers to callers without customer.view list active people only, without status;
--      every duplicate answer is audited; probes count against the search rate limit.
--  m1: format/invisible characters (zero-width, bidi overrides, BOM...) are refused in names and tags
--      (ZWNJ/ZWJ stay allowed for Urdu/Persian).
--  m2: phone normalisation: Arabic-Indic digits, bare "92…" consistent with "+92…", mobiles exactly 10
--      national digits.
--  m3: concurrent creates/edits on one number are serialised with an advisory transaction lock.
--  nits: control characters refused in notes; only active branches can become a preferred branch.

-- Helpers -------------------------------------------------------------------------------------------
create function private.customer_has_hidden_chars(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p, '') ~ '[­؀-؅؜۝܏᠎​‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]';
$$;

create or replace function private.normalize_pk_phone(p_phone text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_raw text := translate(btrim(coalesce(p_phone, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_digits text;
begin
  if length(v_raw) = 0 or length(v_raw) > 30 or v_raw !~ '^\+?[0-9 ()\-.]+$' then
    return null;
  end if;
  v_digits := regexp_replace(v_raw, '\D', '', 'g');
  if v_raw like '+%' then
    if v_digits not like '92%' then return null; end if;  -- only Pakistani numbers
    v_digits := substr(v_digits, 3);
  elsif v_digits like '00%' then
    if v_digits not like '0092%' then return null; end if;
    v_digits := substr(v_digits, 5);
  elsif v_digits like '92%' and length(v_digits) >= 11 then
    v_digits := substr(v_digits, 3);
  end if;
  if v_digits like '0%' then
    v_digits := substr(v_digits, 2);
  end if;
  -- mobiles: 3 + 9 digits; landlines: 9-10 digits not starting with 0 or 3
  if v_digits ~ '^3[0-9]{9}$' or v_digits ~ '^[124-9][0-9]{8,9}$' then
    return '+92' || v_digits;
  end if;
  return null;
end;
$$;

-- "0300 *******": the first four digits only.
create or replace function private.mask_pk_phone(p_e164 text) returns text
language sql immutable set search_path = '' as $$
  select case when p_e164 is null or p_e164 !~ '^\+92[0-9]{9,10}$' then null
              else '0' || substr(p_e164, 4, 3) || ' ' || repeat('*', length(p_e164) - 6) end;
$$;

create or replace function private.customer_tags_valid(p_tags text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(cardinality(p_tags), 0) <= 10
     and not exists (select 1 from unnest(coalesce(p_tags, '{}')) t
                      where t is null or t <> btrim(t) or length(t) not between 1 and 30 or t ~ '[[:cntrl:],]'
                         or private.customer_has_hidden_chars(t));
$$;
revoke all on function private.customer_has_hidden_chars(text) from public, anon;

alter table public.customers
  add constraint customers_name_visible check (not private.customer_has_hidden_chars(full_name)),
  add constraint customers_notes_clean check (notes is null or notes !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]');

drop function private.customer_validate(uuid, text, text, text, text[], text, uuid);
create function private.customer_validate(
  p_tenant_id uuid, p_full_name text, p_email text, p_segment text, p_tags text[], p_notes text,
  p_preferred_branch_id uuid, p_keep_branch_id uuid default null
) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if length(btrim(coalesce(p_full_name, ''))) not between 2 and 120 or p_full_name ~ '[[:cntrl:]]'
     or private.customer_has_hidden_chars(p_full_name) then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if p_email is not null and (length(p_email) > 254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if p_segment is null or p_segment not in ('standard', 'returning', 'vip', 'lapsed') then
    raise exception 'invalid_segment' using errcode = 'P0001';
  end if;
  if not private.customer_tags_valid(p_tags) then
    raise exception 'invalid_tags' using errcode = 'P0001';
  end if;
  if p_notes is not null and (length(p_notes) > 2000 or p_notes ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]') then
    raise exception 'invalid_notes' using errcode = 'P0001';
  end if;
  -- a new preferred branch must be an active branch of this business (an existing one may stay)
  if p_preferred_branch_id is not null and p_preferred_branch_id is distinct from p_keep_branch_id
     and not exists (select 1 from public.branches b where b.id = p_preferred_branch_id
                       and b.tenant_id = p_tenant_id and b.status = 'active') then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function private.customer_validate(uuid, text, text, text, text[], text, uuid, uuid) from public, anon, authenticated;

-- Matches on one number. p_minimal: active customers only, without status (callers without customer.view).
drop function private.customer_phone_matches(uuid, text, uuid, text);
create function private.customer_phone_matches(p_tenant_id uuid, p_phone text, p_exclude uuid, p_name text, p_minimal boolean)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name,
                                               'phone_masked', private.mask_pk_phone(c.phone_e164))
                            || case when p_minimal then '{}'::jsonb else jsonb_build_object('status', c.status) end
                            order by c.full_name), '[]'::jsonb)
    from (select x.id, x.full_name, x.phone_e164, x.status
            from public.customers x
           where x.tenant_id = p_tenant_id and x.phone_e164 = p_phone
             and (p_exclude is null or x.id <> p_exclude)
             and (p_name is null or x.name_normalized = p_name)
             and (not p_minimal or x.status = 'active')
           order by x.full_name
           limit 10) c;
$$;
revoke all on function private.customer_phone_matches(uuid, text, uuid, text, boolean) from public, anon, authenticated;

-- B1: minimal search ---------------------------------------------------------------------------------
create or replace function public.search_customers(p_tenant_id uuid, p_query text)
returns table (id uuid, full_name text, phone_masked text)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_q text := btrim(coalesce(p_query, ''));
  v_mode text;
  v_term text;
  v_count integer := 0;
begin
  if v_uid is null or p_tenant_id is null
     or not (private.has_permission(p_tenant_id, 'customer.search_minimal')
             or private.has_permission(p_tenant_id, 'customer.view')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if length(v_q) > 60 then
    raise exception 'invalid_query' using errcode = 'P0001';
  end if;

  if v_q ~ '[[:alpha:]]' and v_q !~ '^[\s0-9+().٠-٩۰-۹-]*$' then
    v_mode := 'name';
    v_term := lower(btrim(regexp_replace(regexp_replace(v_q, '[^[:alpha:] ''.-]', '', 'g'), '\s+', ' ', 'g')));
    if length(regexp_replace(v_term, '[^[:alpha:]]', '', 'g')) < 2 then
      raise exception 'query_too_short' using errcode = 'P0001';
    end if;
  else
    v_mode := 'phone';
    v_term := private.normalize_pk_phone(v_q);  -- the complete number, matched exactly
    if v_term is null then
      raise exception 'phone_incomplete' using errcode = 'P0001';
    end if;
  end if;

  if not private.rate_limit_hit('customer.search.m:' || v_uid::text, 30, 60)
     or not private.rate_limit_hit('customer.search.h:' || v_uid::text, 300, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  return query
    select c.id, c.full_name, private.mask_pk_phone(c.phone_e164)
      from public.customers c
     where c.tenant_id = p_tenant_id
       and c.status = 'active'
       and case when v_mode = 'phone' then c.phone_e164 = v_term
                else c.name_normalized like v_term || '%' or c.name_normalized like '% ' || v_term || '%' end
     order by (v_mode = 'name' and c.name_normalized like v_term || '%') desc, c.full_name, c.id
     limit 20;
  get diagnostics v_count = row_count;

  perform private.log_audit_event('customer.searched', p_tenant_id, 'customer', null, 'success',
    jsonb_build_object('mode', v_mode, 'results', v_count));
  return;
end;
$$;

-- M2, m3: create ---------------------------------------------------------------------------------------
create or replace function public.create_customer(
  p_tenant_id uuid,
  p_full_name text,
  p_phone text,
  p_email text default null,
  p_segment text default 'standard',
  p_tags text[] default '{}',
  p_notes text default null,
  p_marketing_opt_in boolean default false,
  p_preferred_branch_id uuid default null,
  p_confirm_shared_phone boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_full boolean;
  v_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone text := private.normalize_pk_phone(p_phone);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_segment text := coalesce(p_segment, 'standard');
  v_tags text[] := private.customer_clean_tags(p_tags);
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_can_see boolean;
  v_outcome text;
  v_matches jsonb;
  v_row public.customers;
begin
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'customer.create') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  v_full := private.has_permission(p_tenant_id, 'customer.view');
  if not v_full and (v_segment <> 'standard' or cardinality(v_tags) > 0 or v_notes is not null
                     or p_preferred_branch_id is not null) then
    raise exception 'minimal_fields_only' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.write:' || v_uid::text, 200, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  -- creation answers reveal who uses a number: without customer.view they count as searches
  if not v_full and (not private.rate_limit_hit('customer.search.m:' || v_uid::text, 30, 60)
                     or not private.rate_limit_hit('customer.search.h:' || v_uid::text, 300, 3600)) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  perform private.customer_validate(p_tenant_id, v_name, v_email, v_segment, v_tags, v_notes, p_preferred_branch_id);

  perform pg_advisory_xact_lock(hashtextextended('customer:' || p_tenant_id::text || ':' || v_phone, 0));

  v_can_see := v_full or private.has_permission(p_tenant_id, 'customer.search_minimal');
  if exists (select 1 from public.customers c where c.tenant_id = p_tenant_id and c.phone_e164 = v_phone
              and c.name_normalized = lower(v_name)) then
    v_outcome := 'duplicate';
    v_matches := private.customer_phone_matches(p_tenant_id, v_phone, null, lower(v_name), not v_full);
  elsif not coalesce(p_confirm_shared_phone, false)
        and exists (select 1 from public.customers c where c.tenant_id = p_tenant_id and c.phone_e164 = v_phone
                     and (v_full or c.status = 'active')) then
    v_outcome := 'phone_in_use';
    v_matches := private.customer_phone_matches(p_tenant_id, v_phone, null, null, not v_full);
  end if;
  if v_outcome is not null then
    if not v_can_see then v_matches := '[]'::jsonb; end if;
    perform private.log_audit_event('customer.create_matched', p_tenant_id, 'customer', null, 'success',
      jsonb_build_object('outcome', v_outcome, 'mode', case when v_full then 'full' else 'minimal' end,
                         'matches', jsonb_array_length(v_matches)));
    return jsonb_build_object('status', v_outcome, 'matches', v_matches);
  end if;

  begin
    insert into public.customers (tenant_id, full_name, phone_e164, email, segment, tags, notes,
                                  marketing_opt_in, marketing_opt_in_at, preferred_branch_id, created_by, updated_by)
    values (p_tenant_id, v_name, v_phone, v_email, v_segment, v_tags, v_notes,
            coalesce(p_marketing_opt_in, false), case when coalesce(p_marketing_opt_in, false) then now() end,
            p_preferred_branch_id, v_uid, v_uid)
    returning * into v_row;
  exception when unique_violation then
    return jsonb_build_object('status', 'duplicate', 'matches', '[]'::jsonb);
  end;

  perform private.log_audit_event('customer.created', p_tenant_id, 'customer', v_row.id::text, 'success',
    jsonb_build_object('mode', case when v_full then 'full' else 'minimal' end,
                       'shared_phone', exists (select 1 from public.customers c where c.tenant_id = p_tenant_id
                                                 and c.phone_e164 = v_phone and c.id <> v_row.id),
                       'marketing_opt_in', v_row.marketing_opt_in));
  return jsonb_build_object('status', 'created', 'customer',
    jsonb_build_object('id', v_row.id, 'name', v_row.full_name, 'phone_masked', private.mask_pk_phone(v_row.phone_e164),
                       'version', v_row.version));
end;
$$;

-- m3, nits: update ------------------------------------------------------------------------------------
create or replace function public.update_customer(
  p_customer_id uuid,
  p_expected_version integer,
  p_full_name text,
  p_phone text,
  p_email text,
  p_segment text,
  p_tags text[],
  p_notes text,
  p_marketing_opt_in boolean,
  p_preferred_branch_id uuid,
  p_confirm_shared_phone boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.customers;
  v_row public.customers;
  v_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone text := private.normalize_pk_phone(p_phone);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_segment text := coalesce(p_segment, 'standard');
  v_tags text[] := private.customer_clean_tags(p_tags);
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_opt boolean := coalesce(p_marketing_opt_in, false);
  v_changed text[] := '{}';
begin
  if v_uid is null or p_customer_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.customers where id = p_customer_id;
  if not found or not private.has_permission(v_old.tenant_id, 'customer.update') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.write:' || v_uid::text, 200, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || v_old.tenant_id::text || ':' || v_phone, 0));
  select * into v_old from public.customers where id = p_customer_id for update;
  if v_old.status = 'anonymised' then
    raise exception 'customer_anonymised' using errcode = 'P0001';
  end if;
  if v_old.status = 'archived' then
    raise exception 'customer_archived' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'customer_version_conflict' using errcode = 'P0001';
  end if;
  perform private.customer_validate(v_old.tenant_id, v_name, v_email, v_segment, v_tags, v_notes,
                                    p_preferred_branch_id, v_old.preferred_branch_id);

  if exists (select 1 from public.customers c where c.tenant_id = v_old.tenant_id and c.phone_e164 = v_phone
              and c.name_normalized = lower(v_name) and c.id <> v_old.id) then
    return jsonb_build_object('status', 'duplicate', 'matches',
      private.customer_phone_matches(v_old.tenant_id, v_phone, v_old.id, lower(v_name), false));
  end if;
  if v_phone is distinct from v_old.phone_e164 and not coalesce(p_confirm_shared_phone, false)
     and exists (select 1 from public.customers c where c.tenant_id = v_old.tenant_id and c.phone_e164 = v_phone
                  and c.id <> v_old.id) then
    return jsonb_build_object('status', 'phone_in_use', 'matches',
      private.customer_phone_matches(v_old.tenant_id, v_phone, v_old.id, null, false));
  end if;

  if v_name is distinct from v_old.full_name then v_changed := array_append(v_changed, 'name'); end if;
  if v_phone is distinct from v_old.phone_e164 then v_changed := array_append(v_changed, 'phone'); end if;
  if v_email is distinct from v_old.email::text then v_changed := array_append(v_changed, 'email'); end if;
  if v_segment is distinct from v_old.segment then v_changed := array_append(v_changed, 'segment'); end if;
  if v_tags is distinct from v_old.tags then v_changed := array_append(v_changed, 'tags'); end if;
  if v_notes is distinct from v_old.notes then v_changed := array_append(v_changed, 'notes'); end if;
  if v_opt is distinct from v_old.marketing_opt_in then v_changed := array_append(v_changed, 'marketing_opt_in'); end if;
  if p_preferred_branch_id is distinct from v_old.preferred_branch_id then v_changed := array_append(v_changed, 'preferred_branch'); end if;
  if cardinality(v_changed) = 0 then
    return jsonb_build_object('status', 'unchanged', 'customer',
      jsonb_build_object('id', v_old.id, 'name', v_old.full_name, 'version', v_old.version));
  end if;

  begin
    update public.customers
       set full_name = v_name, phone_e164 = v_phone, email = v_email, segment = v_segment, tags = v_tags,
           notes = v_notes, marketing_opt_in = v_opt,
           marketing_opt_in_at = case when not v_opt then null
                                      when v_old.marketing_opt_in then v_old.marketing_opt_in_at
                                      else now() end,
           preferred_branch_id = p_preferred_branch_id, updated_by = v_uid, version = v_old.version + 1
     where id = v_old.id
    returning * into v_row;
  exception when unique_violation then
    return jsonb_build_object('status', 'duplicate', 'matches', '[]'::jsonb);
  end;

  perform private.log_audit_event('customer.updated', v_row.tenant_id, 'customer', v_row.id::text, 'success',
    jsonb_build_object('fields', to_jsonb(v_changed)) ||
    case when 'marketing_opt_in' = any (v_changed) then jsonb_build_object('marketing_opt_in', v_opt) else '{}'::jsonb end);
  return jsonb_build_object('status', 'updated', 'customer',
    jsonb_build_object('id', v_row.id, 'name', v_row.full_name, 'version', v_row.version));
end;
$$;

-- M1: export as one jsonb value -------------------------------------------------------------------------
drop function public.export_customers(uuid, boolean);
create function public.export_customers(p_tenant_id uuid, p_include_archived boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
  v_count integer;
begin
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'customer.export') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.export:' || v_uid::text || ':' || p_tenant_id::text, 5, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.full_name, x.id), '[]'::jsonb), count(*)::integer
    into v_rows, v_count
    from (select c.id, c.full_name, c.phone_e164, c.email::text as email, c.segment, c.tags, c.marketing_opt_in,
                 c.marketing_opt_in_at, b.name as preferred_branch, c.status, c.created_at
            from public.customers c
            left join public.branches b on b.tenant_id = c.tenant_id and b.id = c.preferred_branch_id
           where c.tenant_id = p_tenant_id
             and (c.status = 'active' or (coalesce(p_include_archived, false) and c.status = 'archived'))
           order by c.full_name, c.id
           limit 10001) x;

  perform private.log_audit_event('customer.exported', p_tenant_id, 'customer', null, 'success',
    jsonb_build_object('rows', least(v_count, 10000), 'truncated', v_count > 10000,
                       'include_archived', coalesce(p_include_archived, false)));
  return jsonb_build_object('rows', v_rows, 'truncated', v_count > 10000);
end;
$$;
comment on function public.export_customers(uuid, boolean) is
  'SECURITY DEFINER (FEAT-013): customer export (customer.export) as one jsonb value {rows, truncated}; rate-limited; audited with row count.';
revoke all on function public.export_customers(uuid, boolean) from public, anon;
grant execute on function public.export_customers(uuid, boolean) to authenticated;
