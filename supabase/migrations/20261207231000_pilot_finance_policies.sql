-- Pilot operating policies D-16 (a) and (c). Forward-only.
--
-- (a) Cancelling or marking no-show on a booking voids its invoice when nothing was paid on it.
--     Before this, unpaid invoices of cancelled/no-show bookings stayed 'open' and were reported as
--     outstanding forever, and the package trigger reopened the voided invoice of a cancelled
--     package booking, so the customer appeared to owe the full service price.
--     Paid or part-paid invoices are unchanged: money goes back only through record_payment_refund.
-- (c) Daily cash reconciliation and the finance summary count cash package sales and refunds of
--     cash package sales. Package refunds have no method of their own; they are returned through
--     the purchase's method (FEAT-020), so a refund of a cash purchase is cash out.

-- (a) -------------------------------------------------------------------------------------------
create function private.void_unpaid_invoice_on_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('cancelled', 'no_show') and new.status is distinct from old.status then
    update public.invoices i set status = 'void', version = i.version + 1
     where i.tenant_id = new.tenant_id and i.appointment_id = new.id
       and i.status = 'open' and i.paid_paisa = 0
       and not exists (select 1 from public.payment_records p where p.tenant_id = i.tenant_id and p.invoice_id = i.id);
  end if;
  return new;
end $$;
revoke all on function private.void_unpaid_invoice_on_cancel() from public, anon, authenticated;
create trigger appointment_cancel_voids_unpaid_invoice after update of status on public.appointments
  for each row execute function private.void_unpaid_invoice_on_cancel();

-- The package release no longer reopens the voided invoice of a cancelled package booking.
create or replace function private.package_on_appointment_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_use public.package_uses%rowtype;
begin
  select * into v_use from public.package_uses where appointment_id=old.id and status='reserved' for update;
  if not found then return new; end if;
  if (new.tenant_id,new.branch_id,new.customer_id,new.service_id,new.starts_at) is distinct from
     (old.tenant_id,old.branch_id,old.customer_id,old.service_id,old.starts_at) then raise exception 'package_reserved_appointment_cannot_change'; end if;
  if new.status='completed' and old.status<>'completed' then
    update public.package_uses set status='consumed',finished_at=now() where id=v_use.id;
    perform private.log_audit_event('package.changed',new.tenant_id,'package',v_use.purchase_id::text,'success',jsonb_build_object('operation','consume','appointment_id',new.id));
  elsif new.status in ('cancelled','no_show') and new.status<>old.status then
    update public.package_purchases set sessions_remaining=sessions_remaining+1 where id=v_use.purchase_id;
    update public.package_uses set status='released',finished_at=now() where id=v_use.id;
    perform private.log_audit_event('package.changed',new.tenant_id,'package',v_use.purchase_id::text,'success',jsonb_build_object('operation','release','appointment_id',new.id));
  end if;
  return new;
end $$;
revoke all on function private.package_on_appointment_change() from public, anon, authenticated;

-- Existing data: void unpaid invoices of bookings that are already cancelled or no-show.
update public.invoices i set status = 'void', version = i.version + 1
  from public.appointments a
 where a.tenant_id = i.tenant_id and a.id = i.appointment_id and a.status in ('cancelled', 'no_show')
   and i.status = 'open' and i.paid_paisa = 0
   and not exists (select 1 from public.payment_records p where p.tenant_id = i.tenant_id and p.invoice_id = i.id);

-- (c) -------------------------------------------------------------------------------------------
-- Package cash per branch, for branches where the caller holds finance.view. Definer so finance
-- staff who do not sell packages still see the cash total; returns aggregates only.
create function private.package_cash(p_tenant_id uuid, p_from timestamptz, p_to timestamptz)
returns table(branch_id uuid, cash_in_paisa bigint, cash_out_paisa bigint)
language sql stable security definer set search_path = '' as $$
  with ins as (
    select pp.branch_id, sum(pp.price_paisa)::bigint as amount
      from public.package_purchases pp
     where pp.tenant_id = p_tenant_id and pp.method = 'cash'
       and pp.created_at >= p_from and pp.created_at < p_to
     group by pp.branch_id
  ), outs as (
    select r.branch_id, sum(r.amount_paisa)::bigint as amount
      from public.package_refunds r
      join public.package_purchases pp on pp.tenant_id = r.tenant_id and pp.id = r.purchase_id
     where r.tenant_id = p_tenant_id and pp.method = 'cash'
       and r.created_at >= p_from and r.created_at < p_to
     group by r.branch_id
  )
  select coalesce(i.branch_id, o.branch_id), coalesce(i.amount, 0), coalesce(o.amount, 0)
    from ins i full join outs o on o.branch_id = i.branch_id
   where (select private.mfa_satisfied())
     and private.has_branch_permission(p_tenant_id, coalesce(i.branch_id, o.branch_id), 'finance.view');
$$;
revoke all on function private.package_cash(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function private.package_cash(uuid, timestamptz, timestamptz) to authenticated;

create or replace function public.finance_summary(p_tenant_id uuid,p_from date,p_to date)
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
  ), pkg as (
    select * from private.package_cash(p_tenant_id, p_from::timestamp at time zone 'Asia/Karachi',
      (p_to+1)::timestamp at time zone 'Asia/Karachi')
  ), balances as (
    select i.branch_id, sum(i.total_paisa-i.paid_paisa)::bigint as outstanding
    from public.invoices i where i.tenant_id=p_tenant_id and i.status <> 'void'
      and private.has_branch_permission(i.tenant_id,i.branch_id,'finance.view')
    group by i.branch_id
  ), branches as (
    select t.branch_id from tx t union select p.branch_id from pkg p union select b.branch_id from balances b
  )
  select br.branch_id, coalesce(t.gross,0), coalesce(t.refunds,0),
    coalesce(t.cash_in,0)+coalesce(p.cash_in_paisa,0), coalesce(t.cash_out,0)+coalesce(p.cash_out_paisa,0),
    coalesce(b.outstanding,0)
  from branches br
  left join tx t on t.branch_id=br.branch_id
  left join pkg p on p.branch_id=br.branch_id
  left join balances b on b.branch_id=br.branch_id;
$$;
revoke all on function public.finance_summary(uuid,date,date) from public,anon,authenticated;
grant execute on function public.finance_summary(uuid,date,date) to authenticated;

create or replace function public.close_cash_day(p_tenant_id uuid, p_branch_id uuid, p_business_date date,
  p_opening_paisa bigint, p_counted_paisa bigint, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_from timestamptz;
  v_to timestamptz;
  v_received bigint;
  v_refunded bigint;
  v_pkg_in bigint;
  v_pkg_out bigint;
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
  -- D-16 (c): cash package sales and refunds of cash package sales are in the drawer too.
  select coalesce(sum(pp.price_paisa),0) into v_pkg_in
    from public.package_purchases pp
    where pp.tenant_id=p_tenant_id and pp.branch_id=p_branch_id and pp.method='cash'
      and pp.created_at >= v_from and pp.created_at < v_to;
  select coalesce(sum(r.amount_paisa),0) into v_pkg_out
    from public.package_refunds r join public.package_purchases pp on pp.tenant_id=r.tenant_id and pp.id=r.purchase_id
    where r.tenant_id=p_tenant_id and r.branch_id=p_branch_id and pp.method='cash'
      and r.created_at >= v_from and r.created_at < v_to;
  v_received := v_received + v_pkg_in;
  v_refunded := v_refunded + v_pkg_out;
  if p_counted_paisa <> p_opening_paisa + v_received - v_refunded and length(btrim(p_note)) < 3
    then raise exception 'variance_reason_required'; end if;
  insert into public.cash_reconciliations(tenant_id,branch_id,business_date,opening_paisa,
    received_paisa,refunded_paisa,counted_paisa,note,recorded_by)
  values(p_tenant_id,p_branch_id,p_business_date,p_opening_paisa,v_received,v_refunded,
    p_counted_paisa,btrim(p_note),v_uid) returning id into v_id;
  perform private.log_audit_event('payment.cash_day_closed',p_tenant_id,'cash_reconciliation',
    v_id::text,'success',jsonb_build_object('branch_id',p_branch_id,'business_date',p_business_date,
    'variance_paisa',p_counted_paisa-p_opening_paisa-v_received+v_refunded,
    'package_cash_in_paisa',v_pkg_in,'package_cash_out_paisa',v_pkg_out));
  return v_id;
end;
$$;
revoke all on function public.close_cash_day(uuid,uuid,date,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.close_cash_day(uuid,uuid,date,bigint,bigint,text) to authenticated;
