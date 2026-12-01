-- Manual refunds: immutable reversal records; never delete original collections.
-- The invoice lock serializes collections and refunds. All writes use the authenticated RPC.
create table public.payment_refunds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  invoice_id uuid not null,
  payment_id uuid not null references public.payment_records(id),
  amount_paisa bigint not null check (amount_paisa > 0),
  reason text not null check (length(btrim(reason)) between 3 and 250),
  idempotency_key uuid not null,
  authorized_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, invoice_id) references public.invoices(tenant_id, id),
  unique (tenant_id, idempotency_key)
);
create index payment_refunds_payment_idx on public.payment_refunds(payment_id);
create index payment_refunds_invoice_idx on public.payment_refunds(tenant_id, invoice_id);
alter table public.payment_refunds enable row level security;
revoke all on public.payment_refunds from public, anon, authenticated;
grant select on public.payment_refunds to authenticated;
create policy payment_refunds_read on public.payment_refunds for select to authenticated
using ((select private.mfa_satisfied()) and exists (
  select 1 from public.invoices i where i.id = payment_refunds.invoice_id
    and i.tenant_id = payment_refunds.tenant_id
    and private.has_branch_permission(i.tenant_id, i.branch_id, 'finance.view')
));

create function public.record_payment_refund(
  p_tenant_id uuid, p_payment_id uuid, p_amount_paisa bigint, p_reason text, p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payment public.payment_records%rowtype;
  v_invoice public.invoices%rowtype;
  v_refund public.payment_refunds%rowtype;
  v_already bigint;
begin
  if v_uid is null or private.session_aal() is distinct from 'aal2' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_payment_id is null or p_amount_paisa is null or p_amount_paisa <= 0
     or p_idempotency_key is null or p_reason is null
     or length(btrim(p_reason)) not between 3 and 250 then
    raise exception 'invalid_refund';
  end if;
  select * into v_payment from public.payment_records where id = p_payment_id and tenant_id = p_tenant_id;
  select * into v_invoice from public.invoices where id = v_payment.invoice_id
    and tenant_id = v_payment.tenant_id;
  if v_invoice.id is null or not private.has_branch_permission(
    v_invoice.tenant_id, v_invoice.branch_id, 'payment.refund') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_invoice from public.invoices where id = v_invoice.id for update;
  if not private.has_branch_permission(v_invoice.tenant_id, v_invoice.branch_id, 'payment.refund') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_refund from public.payment_refunds where tenant_id = v_invoice.tenant_id
    and idempotency_key = p_idempotency_key;
  if found then
    if v_refund.payment_id <> p_payment_id or v_refund.amount_paisa <> p_amount_paisa
       or v_refund.reason <> btrim(p_reason) then raise exception 'idempotency_conflict'; end if;
    return jsonb_build_object('refund_id', v_refund.id, 'invoice_id', v_invoice.id);
  end if;
  if v_invoice.status = 'void' then raise exception 'invoice_unavailable'; end if;
  select coalesce(sum(amount_paisa), 0) into v_already from public.payment_refunds
    where payment_id = p_payment_id;
  if p_amount_paisa > v_payment.amount_paisa - v_already or p_amount_paisa > v_invoice.paid_paisa then
    raise exception 'refund_exceeds_payment';
  end if;
  if not private.rate_limit_hit('payment.refund:' || v_uid::text, 30, 3600) then
    raise exception 'rate_limited';
  end if;
  insert into public.payment_refunds(tenant_id, invoice_id, payment_id, amount_paisa, reason,
    idempotency_key, authorized_by)
  values(v_invoice.tenant_id, v_invoice.id, p_payment_id, p_amount_paisa, btrim(p_reason),
    p_idempotency_key, v_uid) returning * into v_refund;
  update public.invoices set paid_paisa = paid_paisa - p_amount_paisa, version = version + 1,
    status = case when paid_paisa - p_amount_paisa = 0 then 'open' else 'partial' end
    where id = v_invoice.id;
  perform private.log_audit_event('payment.refunded', v_invoice.tenant_id, 'refund',
    v_refund.id::text, 'success', jsonb_build_object('payment_id', p_payment_id,
      'invoice_id', v_invoice.id, 'amount_paisa', p_amount_paisa, 'reason', btrim(p_reason)));
  return jsonb_build_object('refund_id', v_refund.id, 'invoice_id', v_invoice.id);
end;
$$;
revoke all on function public.record_payment_refund(uuid,uuid,bigint,text,uuid) from public, anon, authenticated;
grant execute on function public.record_payment_refund(uuid,uuid,bigint,text,uuid) to authenticated;

-- Read model: security invoker preserves payment, invoice and refund RLS.
-- Explicit finance permission prevents partial ledgers for payment-only receptionists.
create view public.finance_transactions with (security_invoker = true) as
select p.id, p.tenant_id, i.branch_id, p.invoice_id, p.id as payment_id,
  'payment'::text as kind, p.method, p.amount_paisa, p.created_at,
  p.recorded_by as actor_id, p.reference, null::text as reason
from public.payment_records p join public.invoices i
  on i.tenant_id = p.tenant_id and i.id = p.invoice_id
where private.has_branch_permission(i.tenant_id, i.branch_id, 'finance.view')
union all
select r.id, r.tenant_id, i.branch_id, r.invoice_id, r.payment_id,
  'refund'::text, p.method, r.amount_paisa, r.created_at, r.authorized_by,
  p.reference, r.reason
from public.payment_refunds r join public.invoices i
  on i.tenant_id = r.tenant_id and i.id = r.invoice_id
join public.payment_records p on p.id = r.payment_id and p.tenant_id = r.tenant_id
where private.has_branch_permission(i.tenant_id, i.branch_id, 'finance.view');
revoke all on public.finance_transactions from public, anon, authenticated;
grant select on public.finance_transactions to authenticated;

-- Append-only cash count snapshots, not a bank settlement or accounting ledger.
create table public.cash_reconciliations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  business_date date not null,
  opening_paisa bigint not null check (opening_paisa >= 0),
  received_paisa bigint not null check (received_paisa >= 0),
  refunded_paisa bigint not null check (refunded_paisa >= 0),
  counted_paisa bigint not null check (counted_paisa >= 0),
  note text not null check (length(note) <= 250),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, branch_id) references public.branches(tenant_id, id),
  unique (tenant_id, branch_id, business_date)
);
alter table public.cash_reconciliations enable row level security;
revoke all on public.cash_reconciliations from public, anon, authenticated;
grant select on public.cash_reconciliations to authenticated;
create policy cash_reconciliations_read on public.cash_reconciliations for select to authenticated
using ((select private.mfa_satisfied()) and private.has_branch_permission(tenant_id, branch_id, 'finance.view'));

create function public.close_cash_day(p_tenant_id uuid, p_branch_id uuid, p_business_date date,
  p_opening_paisa bigint, p_counted_paisa bigint, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_from timestamptz;
  v_to timestamptz;
  v_received bigint;
  v_refunded bigint;
  v_id uuid;
begin
  if v_uid is null or private.session_aal() is distinct from 'aal2'
    or not private.has_branch_permission(p_tenant_id, p_branch_id, 'finance.view')
    or not private.holds_org_permission(p_tenant_id, 'finance.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_business_date is null or p_business_date >= (now() at time zone 'Asia/Karachi')::date
    or p_opening_paisa is null or p_opening_paisa not between 0 and 100000000000
    or p_counted_paisa is null or p_counted_paisa not between 0 and 100000000000
    or p_note is null or length(p_note) > 250 then raise exception 'invalid_cash_count'; end if;
  v_from := p_business_date::timestamp at time zone 'Asia/Karachi';
  v_to := (p_business_date + 1)::timestamp at time zone 'Asia/Karachi';
  -- Only completed local calendar days are finalizable. New records use server timestamps.
  select coalesce(sum(p.amount_paisa),0) into v_received
    from public.payment_records p join public.invoices i on i.id=p.invoice_id and i.tenant_id=p.tenant_id
    where i.tenant_id=p_tenant_id and i.branch_id=p_branch_id and p.method='cash'
      and p.created_at >= v_from and p.created_at < v_to;
  select coalesce(sum(r.amount_paisa),0) into v_refunded
    from public.payment_refunds r join public.invoices i on i.id=r.invoice_id and i.tenant_id=r.tenant_id
    join public.payment_records p on p.id=r.payment_id and p.tenant_id=r.tenant_id
    where i.tenant_id=p_tenant_id and i.branch_id=p_branch_id and p.method='cash'
      and r.created_at >= v_from and r.created_at < v_to;
  if p_counted_paisa <> p_opening_paisa + v_received - v_refunded and length(btrim(p_note)) < 3
    then raise exception 'variance_reason_required'; end if;
  insert into public.cash_reconciliations(tenant_id,branch_id,business_date,opening_paisa,
    received_paisa,refunded_paisa,counted_paisa,note,recorded_by)
  values(p_tenant_id,p_branch_id,p_business_date,p_opening_paisa,v_received,v_refunded,
    p_counted_paisa,btrim(p_note),v_uid) returning id into v_id;
  perform private.log_audit_event('payment.cash_day_closed',p_tenant_id,'cash_reconciliation',
    v_id::text,'success',jsonb_build_object('branch_id',p_branch_id,'business_date',p_business_date,
    'variance_paisa',p_counted_paisa-p_opening_paisa-v_received+v_refunded));
  return v_id;
end;
$$;
revoke all on function public.close_cash_day(uuid,uuid,date,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.close_cash_day(uuid,uuid,date,bigint,bigint,text) to authenticated;

-- SQL aggregation avoids REST row caps and uses only the caller's finance-visible branches.
create function public.finance_summary(p_tenant_id uuid,p_from date,p_to date)
returns table(branch_id uuid, gross_paisa bigint, refund_paisa bigint, cash_in_paisa bigint,
  cash_out_paisa bigint, outstanding_paisa bigint)
language sql stable security invoker set search_path = '' as $$
  with tx as (
    select t.branch_id,
      coalesce(sum(t.amount_paisa) filter(where t.kind='payment'),0)::bigint as gross,
      coalesce(sum(t.amount_paisa) filter(where t.kind='refund'),0)::bigint as refunds,
      coalesce(sum(t.amount_paisa) filter(where t.kind='payment' and t.method='cash'),0)::bigint as cash_in,
      coalesce(sum(t.amount_paisa) filter(where t.kind='refund' and t.method='cash'),0)::bigint as cash_out
    from public.finance_transactions t
    where t.tenant_id=p_tenant_id and t.created_at >= (p_from::timestamp at time zone 'Asia/Karachi')
      and t.created_at < ((p_to+1)::timestamp at time zone 'Asia/Karachi')
    group by t.branch_id
  ), balances as (
    select i.branch_id, sum(i.total_paisa-i.paid_paisa)::bigint as outstanding
    from public.invoices i where i.tenant_id=p_tenant_id and i.status <> 'void'
      and private.has_branch_permission(i.tenant_id,i.branch_id,'finance.view')
    group by i.branch_id
  )
  select coalesce(t.branch_id,b.branch_id),coalesce(t.gross,0),coalesce(t.refunds,0),
    coalesce(t.cash_in,0),coalesce(t.cash_out,0),coalesce(b.outstanding,0)
  from tx t full join balances b on b.branch_id=t.branch_id;
$$;
revoke all on function public.finance_summary(uuid,date,date) from public,anon,authenticated;
grant execute on function public.finance_summary(uuid,date,date) to authenticated;
