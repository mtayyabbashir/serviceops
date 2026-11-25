---
name: frontend-port
description: Port a screen from the ServiceOps prototype (prototype/assets/app.js) to the Next.js app while preserving its visual design and behaviour. Use when building any UI that exists in the prototype or new screens in its visual language.
---

# Prototype screen port

1. Find the screen's render function in `prototype/assets/app.js` (e.g. `frontdeskPage`), its actions in `handleClick`/`handleSubmit`, and its rules in docs/BUSINESS_RULES.md. Tip: format a scratch copy with Prettier to read it.
2. Rebuild with the shared components that emit the prototype's class names (`card`, `table`, `badge`, `field`, `pageHead`, `stat`, `empty`, modal, toast). Do not introduce new visual styles; add CSS only in the ported stylesheet, using existing tokens.
3. Replace `db`/`scoped()` reads with Server Component queries (RLS) and mutations with Server Actions/RPCs. Map prototype permission flags to codes in docs/PERMISSIONS.md.
4. Add the states the prototype lacks: loading (skeleton), server error (toast + retry), empty, unauthorized.
5. Keep desktop and 390 px mobile layouts; check labels, focus and contrast with axe.
6. Add/refresh the Playwright visual test against `docs/baseline/screenshots/<viewport>-<role>-<page>.png`; explain intentional differences in the PR.
7. Every page under `/app/[tenant]` must call `requireWorkspace(slug, path)` itself (identity, membership, MFA challenge, D-07 set-up); layouts are skipped on client navigations. Server Actions that touch tenant data must do the same.
8. Never edit files in `prototype/`.
