-- KI-06 (FEAT-014 review M2): a paid booking that is cancelled or marked no-show keeps its invoice until
-- the money is returned through record_payment_refund (D-16 a). Once every payment on it has been
-- refunded, that refund set the invoice back to 'open' with nothing paid, so the cancelled booking was
-- reported as owing its full price. Such an invoice is now voided instead, like an unpaid invoice of a
-- cancelled booking. Payments and refunds stay recorded (reports count them whatever the invoice status).
-- Restoring a same-day no-show reopens a void invoice with nothing paid (FEAT-014), as before.
-- Forward-only.

create function private.void_refunded_cancelled_invoice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.paid_paisa = 0 and old.paid_paisa > 0 and new.status = 'open' and new.appointment_id is not null
     and exists (select 1 from public.appointments a
                  where a.id = new.appointment_id and a.tenant_id = new.tenant_id
                    and a.status in ('cancelled', 'no_show')) then
    new.status := 'void';
  end if;
  return new;
end;
$$;
revoke all on function private.void_refunded_cancelled_invoice() from public, anon, authenticated;

create trigger invoices_void_refunded_cancelled before update of paid_paisa on public.invoices
  for each row execute function private.void_refunded_cancelled_invoice();

-- Existing data: fully refunded invoices of bookings that are already cancelled or no-show.
update public.invoices i set status = 'void', version = i.version + 1
  from public.appointments a
 where a.id = i.appointment_id and a.tenant_id = i.tenant_id and a.status in ('cancelled', 'no_show')
   and i.status = 'open' and i.paid_paisa = 0
   and exists (select 1 from public.payment_refunds r where r.invoice_id = i.id and r.tenant_id = i.tenant_id);
