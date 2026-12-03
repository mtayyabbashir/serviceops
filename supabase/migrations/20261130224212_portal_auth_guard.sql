-- Customer registration/recovery guard: never use portal OTP setup to change a staff password.
create function public.portal_auth_eligible(p_slug text,p_email text,p_operation text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare t uuid; u uuid; confirmed boolean;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null or p_email is null or p_operation not in ('signup','recovery') then return false; end if;
 select id,email_confirmed_at is not null into u,confirmed from auth.users where lower(email)=lower(p_email);
 if u is null then return p_operation='signup'; end if;
 if exists(select 1 from public.memberships where user_id=u) or exists(select 1 from auth.mfa_factors where user_id=u and status='verified') then return false; end if;
 if p_operation='signup' then return not confirmed; end if;
 return confirmed and exists(select 1 from public.portal_accounts a join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id and c.status='active' where a.tenant_id=t and a.user_id=u and a.verified_email=lower(p_email) and lower(c.email::text)=a.verified_email);
end $$;
revoke all on function public.portal_auth_eligible(text,text,text) from public,anon,authenticated;
grant execute on function public.portal_auth_eligible(text,text,text) to service_role;
