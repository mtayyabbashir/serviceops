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
