-- Serialize manual payment eligibility with changes to the appointment's payable status.
create or replace function public.record_appointment_payment(
 p_appointment_id uuid,p_amount_paisa bigint,p_method text,p_idempotency_key uuid,p_reference text default null)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_invoice public.invoices%rowtype;
 v_booking public.appointments%rowtype;
 v_payment public.payment_records%rowtype;
 v_uid uuid:=auth.uid();
begin
 if p_appointment_id is null or p_amount_paisa is null or p_amount_paisa<=0
    or p_amount_paisa>1000000000 or p_idempotency_key is null
    or p_method not in ('cash','bank_transfer','card','jazzcash','easypaisa','other')
    or length(coalesce(p_reference,''))>120 then
   raise exception 'invalid_payment' using errcode='P0001';
 end if;
 if v_uid is null or not (select private.mfa_satisfied()) then
   raise exception 'forbidden' using errcode='P0001';
 end if;
 -- Match cancellation and portal checkout's appointment-before-invoice lock order.
 -- A shared appointment lock permits concurrent payments while excluding status changes.
 select a.* into v_booking from public.appointments a
 where a.id = p_appointment_id
   and private.has_branch_permission(a.tenant_id,a.branch_id,'payment.record')
 for share;
 if v_booking.id is null then
   raise exception 'forbidden' using errcode='P0001';
 end if;
 -- Retry safety: the same client key returns the original result, never a second payment.
 select * into v_payment from public.payment_records
 where tenant_id=v_booking.tenant_id and idempotency_key=p_idempotency_key;
 if found then
   if v_payment.invoice_id not in (select id from public.invoices where appointment_id=v_booking.id)
      or v_payment.amount_paisa<>p_amount_paisa or v_payment.method<>p_method then
      raise exception 'idempotency_conflict' using errcode='P0001'; end if;
   select * into v_invoice from public.invoices where id=v_payment.invoice_id;
   return jsonb_build_object('payment_id',v_payment.id,'invoice_id',v_invoice.id,'balance_paisa',v_invoice.total_paisa-v_invoice.paid_paisa);
 end if;
 if v_booking.status in ('cancelled','no_show') then raise exception 'booking_not_payable' using errcode='P0001'; end if;
 select * into v_invoice from public.invoices where appointment_id=p_appointment_id for update;
 -- Check the same idempotency key again after acquiring the invoice lock: a concurrent retry
 -- might have completed while we were waiting. Both calls then return the original payment.
 select * into v_payment from public.payment_records
  where tenant_id=v_booking.tenant_id and idempotency_key=p_idempotency_key;
 if found then
   if v_payment.invoice_id<>v_invoice.id or v_payment.amount_paisa<>p_amount_paisa or v_payment.method<>p_method
   then raise exception 'idempotency_conflict' using errcode='P0001'; end if;
   return jsonb_build_object('payment_id',v_payment.id,'invoice_id',v_invoice.id,
     'balance_paisa',v_invoice.total_paisa-v_invoice.paid_paisa);
 end if;
 if v_invoice.id is null or v_invoice.status='void' then
   raise exception 'invoice_unavailable' using errcode='P0001'; end if;
 if v_invoice.total_paisa-v_invoice.paid_paisa<p_amount_paisa then
   raise exception 'payment_exceeds_balance' using errcode='P0001'; end if;
 if not private.rate_limit_hit('payment.record:'||v_uid::text,100,3600) then
   raise exception 'rate_limited' using errcode='P0001'; end if;
 insert into public.payment_records(tenant_id,invoice_id,amount_paisa,method,reference,idempotency_key,recorded_by)
 values(v_invoice.tenant_id,v_invoice.id,p_amount_paisa,p_method,nullif(btrim(p_reference),''),p_idempotency_key,v_uid)
 returning * into v_payment;
 update public.invoices
 set paid_paisa=paid_paisa+p_amount_paisa,version=version+1,
     status=case when paid_paisa+p_amount_paisa=total_paisa then 'paid' else 'partial' end
 where id=v_invoice.id returning * into v_invoice;
 perform private.log_audit_event('payment.recorded',v_invoice.tenant_id,'payment',v_payment.id::text,'success',
   jsonb_build_object('invoice_id',v_invoice.id,'amount_paisa',p_amount_paisa,'method',p_method));
 return jsonb_build_object('payment_id',v_payment.id,'invoice_id',v_invoice.id,'balance_paisa',v_invoice.total_paisa-v_invoice.paid_paisa);
end;
$$;
