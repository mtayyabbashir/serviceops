# FEAT-017 — Live workspace overview

Status: **Code implemented on feature branch; CI and live staging verification pending.**

## Scope

- Replace outdated Wave 0 engineering placeholders with live, tenant-scoped counts.
- Show upcoming confirmed/active appointments in next 7 days, active customers, services and staff only if the viewer has the corresponding permission.
- For booking-only agents, no customer directory or appointment aggregate is loaded.
- Provide links to only the implemented modules allowed by permission and the profile page.

## Data and security

Queries use the user-scoped Supabase server client, tenant ID resolved from verified workspace membership, plus RLS. No new tables, privileges, policy, dependency, credentials, or exports.

## Verification

CI pending. Manual verification needs a populated staging tenant and accounts from at least Business Admin, Service Provider, and Mobile Booking Agent roles. No assertion of passing CI, E2E or staging tests until observed.
