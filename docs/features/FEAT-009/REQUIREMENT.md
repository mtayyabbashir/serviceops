# FEAT-009: Activity & Audit Log Viewer: Requirement

**Wave:** 1 · **Prototype:** `auditPage()` / `activityList()` (SCR-29, nav id `audit`) · **Inventory:** SCR-29, UI-04

## Business objective

Business owners can see who did what in their business (security events, role changes, refused attempts, exports), investigate one event in detail, and hand a CSV to an auditor, without engineering help and without exposing secrets or other businesses' data.

## Actors

Holders of `audit.view` (Business Admin by default; high-privilege, so an aal2 session is required while D-07 is on) · everyone else gets the standard no-access page.

## Scope

Real `/app/[tenant]/audit` page: server-side keyset-paginated list (50 per page), filters (Asia/Karachi date range, activity type, outcome, person), free-text search, human-readable labels, actor names, detail dialog with masked key/value metadata, audited and rate-limited CSV export (max 10,000 rows).
**Out of scope:** the workspace Overview "Recent activity" card (Wave 2 dashboard), the platform-wide audit console (FEAT-008), the retention purge job.

## Decisions taken under D-13 (Product Owner can overrule)

| ID    | Decision                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D9-1  | No policy change: `audit_events_select` stays as is; the list RPC is SECURITY INVOKER, so RLS (audit.view, MFA, D-07) decides what is visible.                                                                                                                                                                                                                                                                      |
| D9-2  | The tenant log shows only events stamped with that tenant. Sign-in events (`auth.*`) are recorded without a tenant today (they happen before a business is chosen), so they do not appear; refused `access.*` attempts do.                                                                                                                                                                                          |
| D9-3  | Actor names come from a SECURITY DEFINER RPC that names only people who have or had a membership (any status) in the tenant. Others show as "Former member"; automated work as "System"; platform staff/actions as "Platform".                                                                                                                                                                                      |
| D9-4  | The screen and the CSV mask raw IPs (IPv4 last octet; IPv6 /48 after expansion; IPv4-mapped shown as masked IPv4), email fingerprints (8 characters) and secret-looking keys or values (any naming style, at any depth; JWTs). This is a presentation control (D9-10), not secrecy from `audit.view` holders.                                                                                                       |
| D9-5  | Export is generated server-side by one database function that checks `audit.view`, rate-limits (10 per person per hour), reads at most 10,001 rows and records `audit.exported` (row count + filters) in the same transaction.                                                                                                                                                                                      |
| D9-6  | CSV cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading apostrophe (formula injection); UTF-8 BOM, CRLF, times as `YYYY-MM-DD HH:MM:SS PKT`.                                                                                                                                                                                                                                                            |
| D9-7  | Activity types are prefix groups: Sign-in & security (`auth.`, `access.`), Roles & permissions, Team & invitations, Settings, Platform (`platform.`, `system.`), Audit log. Future modules add prefixes and labels.                                                                                                                                                                                                 |
| D9-8  | Paging is "Newer / Older" by event id (keyset); no total count (counting large logs is slow and not needed).                                                                                                                                                                                                                                                                                                        |
| D9-9  | A refused export (no permission) is recorded as `access.audit_export.denied` by trusted server code.                                                                                                                                                                                                                                                                                                                |
| D9-10 | (Stage 8 review m4) RLS stays as is: `audit.view` holders may read raw `audit_events` rows and call `audit_events_search` directly through the Data API. Masking and the audited export are presentation and accountability controls (fewer accidental disclosures, a trail of bulk exports), not secrecy or exfiltration controls. Secrets must therefore never be written into audit metadata in the first place. |
