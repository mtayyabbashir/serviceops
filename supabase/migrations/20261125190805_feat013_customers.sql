-- FEAT-013 Customers (SCR-10; BR-CU-01..04; docs/features/FEAT-013/TSD.md).
--
-- One business-wide customer directory per tenant (not split by branch, PERMISSIONS.md §2).
--  * Reads: RLS, `customer.view` only. Booking-only roles never read the table; they use the minimal
--    search RPC (id, name, masked phone), which is rate-limited and audited (BR-CU-04).
--  * Writes: SECURITY DEFINER RPCs only (the table has no API write privileges). Each derives the tenant
--    from the stored row or checks the permission for the given tenant through the MFA-aware helpers,
--    normalises the phone (BR-CU-02), applies the duplicate rules (D13-1), rate-limits, and audits in the
--    same transaction. Audit metadata never contains names, phones, emails or notes.
--  * Errors: SQLSTATE P0001 with a stable message key the app maps to text.
--  * No medical or clinical data is stored here (D-11).

create extension if not exists pg_trgm with schema extensions;

-- Phone helpers ------------------------------------------------------------------------------------
-- Pakistani numbers in E.164 (+92 followed by a 9–10 digit national number that does not start with 0).
-- Accepts 03001234567, 0300-1234567, +92 300 1234567, 0092 300 1234567, 92 300 1234567 and +92 0300…
-- Mirrors src/modules/customers/phone.ts (unit-tested); the database is the authority.
create function private.normalize_pk_phone(p_phone text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_raw text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(v_raw) = 0 or length(v_raw) > 30 or v_raw !~ '^\+?[0-9 ()\-.]+$' then
    return null;
  end if;
  if v_raw like '+%' then
    if v_digits not like '92%' then return null; end if;
    v_digits := substr(v_digits, 3);
  elsif v_digits like '00%' then
    if v_digits not like '0092%' then return null; end if;
    v_digits := substr(v_digits, 5);
  elsif v_digits like '92%' and length(v_digits) in (12, 13) then
    v_digits := substr(v_digits, 3);
  end if;
  if v_digits like '0%' then
    v_digits := substr(v_digits, 2);
  end if;
  if v_digits !~ '^[1-9][0-9]{8,9}$' then
    return null;
  end if;
  return '+92' || v_digits;
end;
$$;

-- 03*****4567: national prefix digit and the last four digits only.
create function private.mask_pk_phone(p_e164 text) returns text
language sql immutable set search_path = '' as $$
  select case when p_e164 is null or p_e164 !~ '^\+92[0-9]{9,10}$' then null
              else '0' || substr(p_e164, 4, 1) || repeat('*', length(p_e164) - 8) || right(p_e164, 4) end;
$$;

create function private.customer_tags_valid(p_tags text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(cardinality(p_tags), 0) <= 10
     and not exists (select 1 from unnest(coalesce(p_tags, '{}')) t
                      where t is null or t <> btrim(t) or length(t) not between 1 and 30 or t ~ '[[:cntrl:],]');
$$;


-- customers ----------------------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) between 2 and 120 and full_name !~ '[[:cntrl:]]'),
  name_normalized text generated always as (lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g'))) stored,
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+92[1-9][0-9]{8,9}$'),
  email extensions.citext check (email is null or (length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  segment text not null default 'standard' check (segment in ('standard', 'returning', 'vip', 'lapsed')),
  tags text[] not null default '{}' check (private.customer_tags_valid(tags)),
  notes text check (notes is null or length(notes) <= 2000),
  marketing_opt_in boolean not null default false,
  marketing_opt_in_at timestamptz,
  preferred_branch_id uuid,
  status text not null default 'active' check (status in ('active', 'archived', 'anonymised')),
  archived_at timestamptz,
  anonymised_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_tenant_id_id_key unique (tenant_id, id),  -- target for composite FKs (bookings, payments)
  constraint customers_preferred_branch_fk foreign key (tenant_id, preferred_branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint customers_phone_required check (status = 'anonymised' or phone_e164 is not null),  -- BR-CU-01
  constraint customers_opt_in_time check (marketing_opt_in = (marketing_opt_in_at is not null)),  -- BR-CU-03
  constraint customers_anonymised_state check (
    (status = 'anonymised') = (anonymised_at is not null)
    and (status <> 'anonymised' or (phone_e164 is null and email is null and notes is null and cardinality(tags) = 0
                                    and not marketing_opt_in and preferred_branch_id is null))
  )
);
comment on table public.customers is
  'FEAT-013: business-wide customer directory. Read with customer.view (RLS); written only through the customer RPCs. No medical data (D-11).';
comment on column public.customers.phone_e164 is 'Normalised Pakistani phone (+92…), BR-CU-02. Null only once anonymised.';

-- D13-1: families may share a number (BR-CU-01), but the same name on the same number is one person.
create unique index customers_tenant_phone_name_key on public.customers (tenant_id, phone_e164, name_normalized)
  where phone_e164 is not null;
create index customers_tenant_phone_idx on public.customers (tenant_id, phone_e164 text_pattern_ops);
create index customers_tenant_created_idx on public.customers (tenant_id, created_at desc);
create index customers_name_trgm_idx on public.customers using gin (name_normalized extensions.gin_trgm_ops);
create index customers_tenant_branch_idx on public.customers (tenant_id, preferred_branch_id);

create trigger customers_updated_at before update on public.customers
  for each row execute function private.set_updated_at();

alter table public.customers enable row level security;

-- Reads: customer.view only (business-wide; a branch-scoped grant still sees the whole directory).
create policy customers_select on public.customers for select to authenticated
  using (tenant_id in (select private.tenant_ids_with_permission('customer.view')));
-- No insert / update / delete policies: writes go through the RPCs below; customers are archived or
-- anonymised, never deleted.
create policy customers_mfa_satisfied on public.customers as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));

revoke all on public.customers from anon, authenticated, service_role;
grant select on public.customers to authenticated, service_role;

-- Internal helpers ----------------------------------------------------------------------------------
-- Customers of a business on one phone number (optionally only those with one normalised name),
-- minimal fields only, for the duplicate prompts.
create function private.customer_phone_matches(p_tenant_id uuid, p_phone text, p_exclude uuid, p_name text default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name,
                                               'phone_masked', private.mask_pk_phone(c.phone_e164),
                                               'status', c.status) order by c.full_name), '[]'::jsonb)
    from (select x.id, x.full_name, x.phone_e164, x.status
            from public.customers x
           where x.tenant_id = p_tenant_id and x.phone_e164 = p_phone
             and (p_exclude is null or x.id <> p_exclude)
             and (p_name is null or x.name_normalized = p_name)
           order by x.full_name
           limit 10) c;
$$;
revoke all on function private.customer_phone_matches(uuid, text, uuid, text) from public, anon, authenticated;

-- Validates and normalises the editable fields; raises a stable key on the first problem.
create function private.customer_clean_tags(p_tags text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(t order by min_ord), '{}')
    from (select btrim(x) as t, min(o) as min_ord
            from unnest(coalesce(p_tags, '{}')) with ordinality as u(x, o)
           where x is not null and btrim(x) <> ''
           group by btrim(x)) s;
$$;

create function private.customer_validate(
  p_tenant_id uuid, p_full_name text, p_email text, p_segment text, p_tags text[], p_notes text,
  p_preferred_branch_id uuid
) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if length(btrim(coalesce(p_full_name, ''))) not between 2 and 120 or p_full_name ~ '[[:cntrl:]]' then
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
  if p_notes is not null and length(p_notes) > 2000 then
    raise exception 'invalid_notes' using errcode = 'P0001';
  end if;
  if p_preferred_branch_id is not null and not exists (
       select 1 from public.branches b where b.id = p_preferred_branch_id and b.tenant_id = p_tenant_id) then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function private.customer_clean_tags(text[]), private.customer_validate(uuid, text, text, text, text[], text, uuid)
  from public, anon, authenticated;

-- Minimal search (BR-CU-04) -------------------------------------------------------------------------
-- For booking and quick booking: exact or prefix phone search (at least 4 digits) or name-word prefix
-- search (at least 2 letters); active customers only; at most 20 results; id, name and masked phone only.
-- Rate-limited per user (30/minute, 300/hour) and audited without the query text (it is personal data).
create function public.search_customers(p_tenant_id uuid, p_query text)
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

  if v_q ~ '[[:alpha:]]' then
    v_mode := 'name';
    -- letters, spaces, apostrophes, dots and hyphens only: nothing that LIKE treats as a wildcard
    v_term := lower(btrim(regexp_replace(regexp_replace(v_q, '[^[:alpha:] ''.-]', '', 'g'), '\s+', ' ', 'g')));
    if length(regexp_replace(v_term, '[^[:alpha:]]', '', 'g')) < 2 then
      raise exception 'query_too_short' using errcode = 'P0001';
    end if;
  else
    v_mode := 'phone';
    v_term := regexp_replace(v_q, '\D', '', 'g');
    if length(v_term) < 4 then
      raise exception 'query_too_short' using errcode = 'P0001';
    end if;
    if v_q ~ '^(\+|00)' then
      v_term := regexp_replace(v_term, '^(00)?92', '');
    elsif v_term like '92%' and length(v_term) >= 12 then
      v_term := substr(v_term, 3);
    end if;
    v_term := '+92' || regexp_replace(v_term, '^0', '');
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
       and case when v_mode = 'phone' then c.phone_e164 like v_term || '%'
                else c.name_normalized like v_term || '%' or c.name_normalized like '% ' || v_term || '%' end
     order by (case when v_mode = 'phone' then c.phone_e164 = v_term else c.name_normalized like v_term || '%' end) desc,
              c.full_name, c.id
     limit 20;
  get diagnostics v_count = row_count;

  perform private.log_audit_event('customer.searched', p_tenant_id, 'customer', null, 'success',
    jsonb_build_object('mode', v_mode, 'results', v_count));
  return;
end;
$$;

-- Create (full form and inline booking creation) ----------------------------------------------------
-- Returns {"status": "created", "customer": {...}} or, without inserting, {"status": "duplicate" |
-- "phone_in_use", "matches": [...]}. `phone_in_use` (another person on the same number) can be
-- overridden with p_confirm_shared_phone; `duplicate` (same name on the same number) cannot.
-- Callers holding customer.create but not customer.view (Mobile Booking Agent: "minimal" in the
-- matrix) may only set name, phone, email and marketing consent.
create function public.create_customer(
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
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  perform private.customer_validate(p_tenant_id, v_name, v_email, v_segment, v_tags, v_notes, p_preferred_branch_id);

  v_can_see := v_full or private.has_permission(p_tenant_id, 'customer.search_minimal');
  if exists (select 1 from public.customers c where c.tenant_id = p_tenant_id and c.phone_e164 = v_phone
              and c.name_normalized = lower(v_name)) then
    return jsonb_build_object('status', 'duplicate', 'matches',
      case when v_can_see then private.customer_phone_matches(p_tenant_id, v_phone, null, lower(v_name))
           else '[]'::jsonb end);
  end if;
  if not coalesce(p_confirm_shared_phone, false)
     and exists (select 1 from public.customers c where c.tenant_id = p_tenant_id and c.phone_e164 = v_phone) then
    return jsonb_build_object('status', 'phone_in_use', 'matches',
      case when v_can_see then private.customer_phone_matches(p_tenant_id, v_phone, null) else '[]'::jsonb end);
  end if;

  begin
    insert into public.customers (tenant_id, full_name, phone_e164, email, segment, tags, notes,
                                  marketing_opt_in, marketing_opt_in_at, preferred_branch_id, created_by, updated_by)
    values (p_tenant_id, v_name, v_phone, v_email, v_segment, v_tags, v_notes,
            coalesce(p_marketing_opt_in, false), case when coalesce(p_marketing_opt_in, false) then now() end,
            p_preferred_branch_id, v_uid, v_uid)
    returning * into v_row;
  exception when unique_violation then
    -- a concurrent request created the same person first
    return jsonb_build_object('status', 'duplicate', 'matches', '[]'::jsonb);
  end;

  perform private.log_audit_event('customer.created', p_tenant_id, 'customer', v_row.id::text, 'success',
    jsonb_build_object('mode', case when v_full then 'full' else 'minimal' end,
                       'shared_phone', coalesce(p_confirm_shared_phone, false)
                                       and exists (select 1 from public.customers c where c.tenant_id = p_tenant_id
                                                     and c.phone_e164 = v_phone and c.id <> v_row.id),
                       'marketing_opt_in', v_row.marketing_opt_in));
  return jsonb_build_object('status', 'created', 'customer',
    jsonb_build_object('id', v_row.id, 'name', v_row.full_name, 'phone_masked', private.mask_pk_phone(v_row.phone_e164),
                       'version', v_row.version));
end;
$$;

-- Update ------------------------------------------------------------------------------------------
create function public.update_customer(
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
  select * into v_old from public.customers where id = p_customer_id for update;
  -- Unknown customer or another business's: same answer (no probing).
  if not found or not private.has_permission(v_old.tenant_id, 'customer.update') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.write:' || v_uid::text, 200, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status = 'anonymised' then
    raise exception 'customer_anonymised' using errcode = 'P0001';
  end if;
  if v_old.status = 'archived' then
    raise exception 'customer_archived' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'customer_version_conflict' using errcode = 'P0001';
  end if;
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  perform private.customer_validate(v_old.tenant_id, v_name, v_email, v_segment, v_tags, v_notes, p_preferred_branch_id);

  if exists (select 1 from public.customers c where c.tenant_id = v_old.tenant_id and c.phone_e164 = v_phone
              and c.name_normalized = lower(v_name) and c.id <> v_old.id) then
    return jsonb_build_object('status', 'duplicate', 'matches',
      private.customer_phone_matches(v_old.tenant_id, v_phone, v_old.id, lower(v_name)));
  end if;
  if v_phone is distinct from v_old.phone_e164 and not coalesce(p_confirm_shared_phone, false)
     and exists (select 1 from public.customers c where c.tenant_id = v_old.tenant_id and c.phone_e164 = v_phone
                  and c.id <> v_old.id) then
    return jsonb_build_object('status', 'phone_in_use', 'matches',
      private.customer_phone_matches(v_old.tenant_id, v_phone, v_old.id));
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

-- Archive / restore (customers are never deleted) ----------------------------------------------------
create function public.set_customer_status(p_customer_id uuid, p_status text, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.customers;
  v_row public.customers;
begin
  if v_uid is null or p_customer_id is null or p_status is null or p_status not in ('active', 'archived') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.customers where id = p_customer_id for update;
  if not found or not private.has_permission(v_old.tenant_id, 'customer.update') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.write:' || v_uid::text, 200, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status = 'anonymised' then
    raise exception 'customer_anonymised' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'customer_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.status = p_status then
    return jsonb_build_object('status', 'unchanged', 'customer', jsonb_build_object('id', v_old.id, 'version', v_old.version));
  end if;

  update public.customers
     set status = p_status, archived_at = case when p_status = 'archived' then now() end,
         updated_by = v_uid, version = v_old.version + 1
   where id = v_old.id
  returning * into v_row;

  perform private.log_audit_event(case when p_status = 'archived' then 'customer.archived' else 'customer.restored' end,
    v_row.tenant_id, 'customer', v_row.id::text, 'success', '{}'::jsonb);
  return jsonb_build_object('status', p_status, 'customer', jsonb_build_object('id', v_row.id, 'version', v_row.version));
end;
$$;

-- Erasure (customer.delete = anonymise; D13-4) --------------------------------------------------------
-- Irreversible: removes every personal field and keeps the id so future bookings and payments keep
-- their history without identifying the person. Business Admin by default (high privilege); requires
-- a two-step-verified (aal2) session even where the D-07 setting is off.
create function public.anonymise_customer(p_customer_id uuid, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.customers;
  v_row public.customers;
begin
  if v_uid is null or p_customer_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.customers where id = p_customer_id for update;
  if not found or not private.has_permission(v_old.tenant_id, 'customer.delete') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if private.session_aal() <> 'aal2' then
    raise exception 'mfa_required' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.erase:' || v_uid::text, 20, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status = 'anonymised' then
    raise exception 'customer_anonymised' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'customer_version_conflict' using errcode = 'P0001';
  end if;

  update public.customers
     set full_name = 'Anonymised customer', phone_e164 = null, email = null, notes = null, tags = '{}',
         segment = 'standard', marketing_opt_in = false, marketing_opt_in_at = null, preferred_branch_id = null,
         status = 'anonymised', anonymised_at = now(), archived_at = coalesce(v_old.archived_at, now()),
         updated_by = v_uid, version = v_old.version + 1
   where id = v_old.id
  returning * into v_row;

  perform private.log_audit_event('customer.anonymised', v_row.tenant_id, 'customer', v_row.id::text, 'success',
    jsonb_build_object('previous_status', v_old.status));
  return jsonb_build_object('status', 'anonymised', 'customer', jsonb_build_object('id', v_row.id, 'version', v_row.version));
end;
$$;

-- Export (customer.export, high privilege) ------------------------------------------------------------
-- Reads at most 10,001 rows (the app writes 10,000 and reports truncation), 5 exports per user and
-- business per hour, audited with the row count in the same transaction. Notes are not exported (data
-- minimisation, D13-6); anonymised records are never exported.
create function public.export_customers(p_tenant_id uuid, p_include_archived boolean default false)
returns table (
  id uuid, full_name text, phone_e164 text, email text, segment text, tags text[], marketing_opt_in boolean,
  marketing_opt_in_at timestamptz, preferred_branch text, status text, created_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'customer.export') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('customer.export:' || v_uid::text || ':' || p_tenant_id::text, 5, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  return query
    select c.id, c.full_name, c.phone_e164, c.email::text, c.segment, c.tags, c.marketing_opt_in,
           c.marketing_opt_in_at, b.name, c.status, c.created_at
      from public.customers c
      left join public.branches b on b.tenant_id = c.tenant_id and b.id = c.preferred_branch_id
     where c.tenant_id = p_tenant_id
       and (c.status = 'active' or (coalesce(p_include_archived, false) and c.status = 'archived'))
     order by c.full_name, c.id
     limit 10001;
  get diagnostics v_count = row_count;

  perform private.log_audit_event('customer.exported', p_tenant_id, 'customer', null, 'success',
    jsonb_build_object('rows', least(v_count, 10000), 'truncated', v_count > 10000,
                       'include_archived', coalesce(p_include_archived, false)));
  return;
end;
$$;

-- Grants ---------------------------------------------------------------------------------------------
comment on function public.search_customers(uuid, text) is
  'SECURITY DEFINER (FEAT-013): minimal customer search (id, name, masked phone) for customer.search_minimal or customer.view; rate-limited; audited without the query.';
comment on function public.create_customer(uuid, text, text, text, text, text[], text, boolean, uuid, boolean) is
  'SECURITY DEFINER (FEAT-013): create a customer (customer.create; minimal fields without customer.view); phone normalised; duplicate rules D13-1; audited.';
comment on function public.update_customer(uuid, integer, text, text, text, text, text[], text, boolean, uuid, boolean) is
  'SECURITY DEFINER (FEAT-013): edit a customer (customer.update); versioned; duplicate rules D13-1; audited with field names only.';
comment on function public.set_customer_status(uuid, text, integer) is
  'SECURITY DEFINER (FEAT-013): archive or restore a customer (customer.update); audited.';
comment on function public.anonymise_customer(uuid, integer) is
  'SECURITY DEFINER (FEAT-013): irreversible erasure of a customer''s personal data (customer.delete, aal2); audited.';
comment on function public.export_customers(uuid, boolean) is
  'SECURITY DEFINER (FEAT-013): customer export rows (customer.export); rate-limited; audited with row count.';

revoke all on function public.search_customers(uuid, text) from public, anon;
revoke all on function public.create_customer(uuid, text, text, text, text, text[], text, boolean, uuid, boolean) from public, anon;
revoke all on function public.update_customer(uuid, integer, text, text, text, text, text[], text, boolean, uuid, boolean) from public, anon;
revoke all on function public.set_customer_status(uuid, text, integer) from public, anon;
revoke all on function public.anonymise_customer(uuid, integer) from public, anon;
revoke all on function public.export_customers(uuid, boolean) from public, anon;
grant execute on function public.search_customers(uuid, text) to authenticated;
grant execute on function public.create_customer(uuid, text, text, text, text, text[], text, boolean, uuid, boolean) to authenticated;
grant execute on function public.update_customer(uuid, integer, text, text, text, text, text[], text, boolean, uuid, boolean) to authenticated;
grant execute on function public.set_customer_status(uuid, text, integer) to authenticated;
grant execute on function public.anonymise_customer(uuid, integer) to authenticated;
grant execute on function public.export_customers(uuid, boolean) to authenticated;

-- Private helpers are never callable by anon (guard test), only by the definer functions above.
revoke all on function private.normalize_pk_phone(text), private.mask_pk_phone(text), private.customer_tags_valid(text[])
  from public, anon;
