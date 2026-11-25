# FEAT-011: Technical Specification

## Database (migration `20261125193000_feat011_services_resources.sql`)

| Table                           | Key columns and constraints                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service_categories`            | `tenant_id`, `name` 2–40; unique `(tenant_id, lower(btrim(name)))`; `unique (tenant_id, id)`                                                                                                                                                                                                                                            |
| `services`                      | `category_id` (composite FK), `name` 2–80 (unique per tenant, case-insensitive), `description` ≤ 500, `duration_minutes` 5–600 step 5, `buffer_before/after_minutes` 0–120 step 5, `price_paisa bigint` 0–1e9, `deposit_paisa` null or 1..price, `currency` 'PKR', `online_bookable`, `status` active/archived, `version`, `created_by` |
| `service_branches`              | PK `(service_id, branch_id)`; composite FKs to `services` (cascade) and `branches`                                                                                                                                                                                                                                                      |
| `resource_types`                | `tenant_id`, `name` 2–40, unique per tenant case-insensitive                                                                                                                                                                                                                                                                            |
| `service_resource_requirements` | PK `(service_id, resource_type_id)`, `quantity` 1–10; composite FKs (service cascade; type restrict)                                                                                                                                                                                                                                    |
| `resources`                     | `branch_id`, `resource_type_id` (composite FKs), `name` 2–60 unique per branch, `capacity` 1–50, `status` active/maintenance/retired, `notes` ≤ 500, `version`, `created_by`                                                                                                                                                            |

- **Privileges:** `authenticated` has SELECT only (insert/update/delete/truncate revoked); `anon` nothing.
- **RLS:** select on the five catalogue tables for `tenant_id in private.active_tenant_ids()`; `resources_select` also requires `branch_id in private.catalog_visible_branch_ids()` (D11-6). No write policies. Restrictive `<table>_mfa_satisfied` policy on all six tables.
- **Helpers:** `private.catalog_visible_branch_ids()` (definer; branches of org roles + active branches of branch roles; MFA-aware) · `private.can_manage_catalog_branch(tenant, branch, perm)` (org-wide grant or `has_branch_permission`) · `private.catalog_category_id` / `catalog_resource_type_id` (find-or-create; limits) · reference hooks `private.service_reference_count` / `resource_reference_count` (return 0; FEAT-014 replaces them).
- **RPCs** (SECURITY DEFINER, `search_path = ''`, `authenticated`, on the reviewed list in `000_security_guards`):
  - `save_service(p_tenant_id, p_service_id, p_name, p_category, p_description, p_duration_minutes, p_buffer_before_minutes, p_buffer_after_minutes, p_price_paisa, p_deposit_paisa, p_online_bookable, p_status, p_branch_ids, p_resource_types, p_expected_version) → services`: `has_permission(service.manage)`, rate limit `catalog.write:<uid>` 300/h, validation, version, D11-3 branch check over old ∪ new branches, name uniqueness, cap; replaces offerings and requirements; audits `service.created|updated|archived|restored`.
  - `remove_service(p_service_id, p_expected_version) → 'deleted'|'archived'`: permission (unknown/foreign → `not_found`), D11-3, version; archive when referenced; audits `service.deleted|archived`.
  - `save_resource(p_tenant_id, p_resource_id, p_branch_id, p_name, p_resource_type, p_capacity, p_status, p_notes, p_expected_version) → resources`: `can_manage_catalog_branch` for the new and the old branch; audits `resource.created|updated|retired`.
  - `remove_resource(p_resource_id, p_expected_version) → 'deleted'|'retired'`.
  - `my_catalog_access(p_tenant_id) → (service_branch_ids, resource_branch_ids)`: answers only about the caller (UI convenience).
- Error keys (SQLSTATE P0001): `forbidden`, `branch_forbidden`, `not_found`, `rate_limited`, `version_conflict`, `invalid_*`, `branches_required`, `*_name_taken`, `*_limit_reached` (mapped in `src/modules/catalog/errors.ts`).

## Stage 8 review hardening (migration `20261125193100_feat011_review_hardening.sql`)

- `private.catalog_text_ok(text, multiline)` (immutable) + CHECK constraints on names, descriptions and notes: refuses C0/DEL controls (multi-line texts keep tab/LF/CR) and U+00AD, U+061C, U+180E, U+200B–200F, U+202A–202E, U+2060–206F, U+FEFF. `private.catalog_clean_name` caps raw length before any regex, collapses whitespace, checks length and characters (after the permission check).
- Labels (D11-15): `catalog_category_id` / `catalog_resource_type_id(tenant, name, may_create)` raise `category_unknown` / `resource_type_unknown` for branch-scoped callers; caps count referenced labels; `private.catalog_purge_orphans(tenant)` runs after every save/remove.
- `my_catalog_access` also returns `service_labels_org`, `resource_labels_org`.
- RPCs replaced: caps checked when an archived service / retired resource becomes live (m6); `branch_suspended` (D11-16); audit adds category, description, buffers, notes (m5); `remove_service`/`remove_resource` don't re-audit an already archived/retired row; retired→active is `resource.restored`; unique violations map to `*_name_taken`; array inputs capped (branches ≤ 200, types ≤ 20 raw / 5 distinct).

## App

- `src/modules/catalog/`: `money.ts` (rupees ↔ paisa, string-based), `schema.ts` (Zod), `service.ts` (types, `blockedMinutes`, `isBookableAt`, `isResourceBookable`, stats, search; no framework imports), `repository.ts` (typed reads: `listServices`, `getService`, `listResources`, `listCatalogLabels`, `getCatalogAccess`, `listBranches`; user-scoped client injected), `actions.ts` (Server Actions: Zod → `getUser()` → tenant from verified membership → RPC), `errors.ts`, `csv.ts`.
- Routes `src/app/app/[tenant]/services` and `/resources` (page, loading, error); each calls `requireWorkspace` and checks D11-1 permissions (no-access card otherwise).
- Components `src/components/catalog/{ServicesManager, ResourcesManager, CatalogToolbar, CatalogStates, NoAccess}.tsx` using the prototype classes (`page-head`, `grid three` stats, `card` + `toolbar`, `data-table`, `modal wide`, `form-grid`, `permission-choice`).
- Navigation: `services` and `resources` entries also visible with `appointment.view` (D11-1).
- `scripts/e2e-docker.sh` passes `E2E_PORT`, `E2E_DB_URL`, `E2E_MAILPIT_URL` into the container (parallel local stacks).

## For FEAT-014

Use `listServices(client, tenantId, { activeOnly: true, branchId })` / `getService` (duration, `bufferBeforeMinutes`, `bufferAfterMinutes`, `requirements[]`), `blockedMinutes()`, `listResources(client, tenantId, { branchId, bookableOnly: true })`. In SQL, join `service_resource_requirements` → `resources` on `(tenant_id, resource_type_id)` with `status = 'active'` and the branch. Replace the two reference hooks with appointment counts (`create or replace`, same signature).
