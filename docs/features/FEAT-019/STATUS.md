# FEAT-019 — Inventory & procurement (draft)

Implemented: branch-specific SKU catalogue and reorder alerts, supplier registration, single-item purchase orders, draft/ordered/partial/received/cancelled lifecycle, atomic full and partial goods receiving, signed stock adjustment and consumption with required reasons, immutable movement history, idempotency keys and audit event. Whole-unit quantities and integer paisa purchase costs.

Permission: existing inventory.manage branch scope; RLS reads and authenticated RPC writes. Branch row lock serializes commands; direct writes denied. No live migration or deployment. Unit and basic database guard tests added but not executed. Generated types provisional pending regeneration. Independent security and behavioral concurrency/tenant tests, formatting, CI and browser regression pending.

Limits: no catalogue editing/archiving UI, multi-line PO, separate approval workflow, supplier invoice settlement, stock transfers, lots/expiry, stock valuation or automatic appointment consumption. Catalogue/order lists currently limited by REST response cap, with warning when truncated. No external purchasing or supplier messages.
