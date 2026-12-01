create or replace function private.industry_booking_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare cfg public.industry_settings%rowtype;r public.industry_service_rules%rowtype;
begin
 if tg_op='UPDATE' then
 if (new.starts_at,new.source,new.service_id,new.branch_id,new.tenant_id) is not distinct from (old.starts_at,old.source,old.service_id,old.branch_id,old.tenant_id) then return new;end if;
 if exists(select 1 from public.industry_appointment_checks where appointment_id=old.id and completed_at is not null) then raise exception 'industry_rebooking_required';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('industry:'||new.tenant_id::text,0));
 select * into cfg from public.industry_settings where tenant_id=new.tenant_id and enabled;
 if not found then return new;end if;
 select * into r from public.industry_service_rules where tenant_id=new.tenant_id and service_id=new.service_id and enabled;
 if not found then return new;end if;
 if new.starts_at<now()+make_interval(mins=>r.minimum_notice_minutes) and r.minimum_notice_minutes>0 then raise exception 'industry_minimum_notice';end if;
 if new.source='online' and not r.online_allowed then raise exception 'industry_online_disabled';end if;
 return new;
end $$;
revoke all on function private.industry_booking_guard() from public,anon,authenticated;
drop trigger industry_booking_guard on public.appointments;
create trigger industry_booking_guard before insert or update of starts_at,source,service_id,branch_id,tenant_id on public.appointments for each row execute function private.industry_booking_guard();
