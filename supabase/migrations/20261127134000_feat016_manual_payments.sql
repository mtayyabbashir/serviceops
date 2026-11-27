-- FEAT-016: appointment invoice and audited payment recording.
-- Prices are stored in integer paisa. Payment gateway settlement is NOT included; only manual
-- payments are recorded. All writes are restricted to definer RPCs.
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  appointment_id uuid not null,
  branch_id uuid not null,
  customer_id uuid not null,
  total_paisa bigint not null check(total_paisa >= 0),
  paid_paisa bigint not null default 0 check(paid_paisa >= 0),
  status text not null default 'open' check(status in ('open','partial','paid','void')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(tenant_id,id),
  unique(appointment_id),
  constraint invoices_booking_fk foreign key(tenant_id,appointment_id) references public.appointments(tenant_id,id),
  constraint invoices_customer_fk foreign key(tenant_id,customer_id) references public.customers(tenant_id,id),
  constraint invoices_branch_fk foreign key(tenant_id,branch_id) references public.branches(tenant_id,id),
  constraint invoices_balance check (paid_paisa<=total_paisa)
);
create index invoices_tenant_branch_idx on public.invoices(tenant_id,branch_id,created_at);
create trigger invoices_updated_at before update on public.invoices
 for each row execute function private.set_updated_at();

create table public.payment_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  invoice_id uuid not null,
  amount_paisa bigint not null check (amount_paisa>0),
  method text not null check(method in ('cash','bank_transfer','card','jazzcash','easypaisa','other')),
  reference text check(reference is null or length(reference)<=120),
  idempotency_key uuid not null,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint payment_records_invoice_fk foreign key(tenant_id,invoice_id) references public.invoices(tenant_id,id),
  unique(tenant_id,idempotency_key)
);
create index payment_records_invoice_idx on public.payment_records(invoice_id,created_at);

-- Recording history is append-only; refunds will be compensating entries in a dedicated workflow.
create function private.reject_payment_mutation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 raise exception 'payment_record_immutable' using errcode='P0001';
end;
$$;
revoke all on function private.reject_payment_mutation() from public,anon,authenticated;
create trigger payment_records_immutable before update or delete on public.payment_records
 for each row execute function private.reject_payment_mutation();

alter table public.invoices enable row level security;
alter table public.payment_records enable row level security;
create policy invoices_read on public.invoices for select to authenticated using
 (private.has_branch_permission(tenant_id,branch_id,'payment.record') or
  private.has_branch_permission(tenant_id,branch_id,'finance.view'));
create policy payment_records_read on public.payment_records for select to authenticated
 using(invoice_id in(select id from public.invoices));
create policy invoices_mfa on public.invoices as restrictive for all to authenticated
 using((select private.mfa_satisfied())) with check((select private.mfa_satisfied()));
create policy payment_records_mfa on public.payment_records as restrictive for all to authenticated
 using((select private.mfa_satisfied())) with check((select private.mfa_satisfied()));
revoke all on public.invoices,public.payment_records from anon,authenticated;
grant select on public.invoices,public.payment_records to authenticated;

-- Every appointment gets an invoice. Booking and invoice commit or roll back together.
create function private.appointment_invoice_after_insert()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.invoices(tenant_id,appointment_id,branch_id,customer_id,total_paisa)
    values(new.tenant_id,new.id,new.branch_id,new.customer_id,new.price_paisa);
  return new;
end;
$$;
revoke all on function private.appointment_invoice_after_insert() from public,anon,authenticated;
create trigger appointment_invoice_created after insert on public.appointments
  for each row execute function private.appointment_invoice_after_insert();

-- Backfill existing bookings (if FEAT-014 was already used before FEAT-016).
insert into public.invoices(tenant_id,appointment_id,branch_id,customer_id,total_paisa)
select tenant_id,id,branch_id,customer_id,price_paisa from public.appointments
on conflict(appointment_id) do nothing;

create function public.record_appointment_payment(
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
 select * into v_booking from public.appointments where id=p_appointment_id;
 if v_uid is null or not (select private.mfa_satisfied())
    or v_booking.id is null
    or not private.has_branch_permission(v_booking.tenant_id,v_booking.branch_id,'payment.record')
      then raise exception 'forbidden' using errcode='P0001'; end if;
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
revoke all on function public.record_appointment_payment(uuid,bigint,text,uuid,text) from public,anon;
grant execute on function public.record_appointment_payment(uuid,bigint,text,uuid,text) to authenticated;
comment on function public.record_appointment_payment(uuid,bigint,text,uuid,text)
 is 'FEAT-016: manual cash/transfer/terminal payment record with idempotency, balance lock, branch permission and audit. Not a payment gateway.';
