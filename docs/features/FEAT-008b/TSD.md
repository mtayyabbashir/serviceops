# FEAT-008b: Technical Specification

## Database (migration `20261125231524_feat008b_tenant_provisioning.sql`)

- `invitations.issued_by_platform boolean not null default false`.
- `private.tenant_provisioning_requests(request_id pk, requested_by, tenant_id, created_at)`: idempotency (RLS on, no API grants).
- Private helpers (no API grants): `is_active_platform_user(uuid)`, `onboarding_industries()`, `tenant_slug_for(text)`, `invitation_sender_label(invitations)`.
- `public.provision_tenant(p_request_id, p_name, p_industry, p_contact_phone, p_owner_email, p_owner_first_name, p_owner_last_name, p_plan, p_branch_name, p_city, p_address, p_opens_at, p_closes_at, p_service_name, p_service_minutes, p_service_price_paisa, p_resource_type)` → `(result, tenant_id, tenant_slug, invitation_id)`. SECURITY DEFINER, `search_path = ''`, `authenticated` only. Order: `is_platform_admin()` → request-id insert (`on conflict do nothing`; a replay by the same admin returns `already_provisioned`) → validation (FEAT-010 `clean_line`, `has_hidden_chars`, `is_reserved_business_name`; FEAT-011 `catalog_clean_name`; FEAT-006 `invitation_clean_line`) → rate limit → inserts (tenant, branch, resource type + resource, category "General" + service + offering + requirement via FEAT-011 helpers, invitation with `invitation_new_token()` / `invitation_ttl()`) → `invitation_enqueue_email` → audit.
- Error keys (P0001): `forbidden, invalid_input, invalid_name, business_name_reserved, business_name_taken, invalid_industry, invalid_phone, invalid_email, invalid_owner_name, owner_is_platform_admin, invalid_plan, invalid_branch_name, invalid_city, invalid_address, invalid_hours, invalid_service_name, invalid_duration, invalid_price, invalid_resource_type, rate_limited, try_again, not_configured`.
- `public.platform_resend_owner_invitation(p_tenant_id)` → `resent` or `forbidden, rate_limited, not_found, tenant_unavailable, owner_already_active, already_member, resend_limit, resend_too_soon, invitation_pending` (returned, like FEAT-006 MN-1).
- `public.platform_tenant_directory()` recreated with `owner_invitation jsonb` (status, pending past expiry reported as `expired`; email, name, expiresAt, lastSentAt, sendCount, latest delivery status).
- FEAT-006 functions replaced, one change each: `private.invitation_enqueue_email` and `public.invitation_preview` use the sender label (D8b-5); `public.accept_invitation` adds the platform sender rule (D8b-4). Grants unchanged (`create or replace`).
- Both new RPCs added to the reviewed-RPC list in `000_security_guards`.

## App

- `src/modules/platform/onboarding.ts`: Zod schemas per step (shared by dialog and action), industries, resource types, plans, `splitOwnerName`, `rupeesToPaisa`.
- `src/modules/platform/actions.ts`: `provisionTenant`, `resendOwnerInvitation`: Zod → `getUser()` → `platform:attempt:<user>` counter → `configureInvitations()` (service role, FEAT-006 MN-2; no other privileged call) → user-scoped RPC → `deliverOutboxAfterResponse()`; `forbidden` recorded as `access.platform_tenant.denied`.
- `src/components/platform/OnboardWizard.tsx` (prototype markup); `TenantDirectory.tsx` (button, owner-invited cell with delivery hint, Resend invite); `directory.ts` (owner invitation); audit labels for the new actions (overview feed, FEAT-009 map); badge colours `owner_invited`, `invitation_expired|revoked`.
