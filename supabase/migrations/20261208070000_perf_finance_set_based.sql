-- Performance (load check 2026-12-08, follow-up to 20261208060000): the finance views and summary still
-- called private.has_branch_permission once per row. On a synthetic tenant with 144k invoices,
-- finance_summary (the finance dashboard) did not finish within 5 minutes. Both now test membership of
-- the caller's permitted (tenant, branch) pairs, evaluated once per query; results are unchanged (same
-- semantics as the RLS rewrite, see that migration). The view keeps security_invoker and its grants
-- (CREATE OR REPLACE VIEW keeps them; the column list is unchanged). finance_summary keeps its signature,
-- volatility, invoker rights, search_path and grants.

create or replace view public.finance_transactions with (security_invoker = true) as
 SELECT p.id,
    p.tenant_id,
    i.branch_id,
    p.invoice_id,
    p.id AS payment_id,
    'payment'::text AS kind,
    p.method,
    p.amount_paisa,
    p.created_at,
    p.recorded_by AS actor_id,
    p.reference,
    NULL::text AS reason
   FROM ((public.payment_records p
     JOIN public.invoices i ON (((i.tenant_id = p.tenant_id) AND (i.id = p.invoice_id))))
  WHERE ((i.tenant_id, i.branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'::text)))
UNION ALL
 SELECT r.id,
    r.tenant_id,
    i.branch_id,
    r.invoice_id,
    r.payment_id,
    'refund'::text AS kind,
    p.method,
    r.amount_paisa,
    r.created_at,
    r.authorized_by AS actor_id,
    p.reference,
    r.reason
   FROM ((public.payment_refunds r
     JOIN public.invoices i ON (((i.tenant_id = r.tenant_id) AND (i.id = r.invoice_id))))
     JOIN public.payment_records p ON (((p.id = r.payment_id) AND (p.tenant_id = r.tenant_id))))
  WHERE ((i.tenant_id, i.branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'::text)));

CREATE OR REPLACE FUNCTION public.finance_summary(p_tenant_id uuid, p_from date, p_to date)
 RETURNS TABLE(branch_id uuid, gross_paisa bigint, refund_paisa bigint, cash_in_paisa bigint, cash_out_paisa bigint, outstanding_paisa bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
      and (i.tenant_id, i.branch_id) in (select * from private.tenant_branch_ids_with_permission('finance.view'))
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
$function$;
