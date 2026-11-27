-- FEAT-014: Mobile Booking Agent is deliberately booking-only.
-- Baseline role template also held appointment.view; remove it for existing role assignments.
-- No permission escalation through desktop URL navigation or Supabase REST reads.
alter table public.role_permissions disable trigger role_permissions_protect_system;
delete from public.role_permissions rp using public.roles r
 where rp.role_id=r.id and r.tenant_id is null
   and r.key='mobile_booking_agent' and rp.permission_code='appointment.view';

alter table public.role_permissions enable trigger role_permissions_protect_system;
