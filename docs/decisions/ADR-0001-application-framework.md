# ADR-0001: Application framework

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

The prototype is ~6,100 lines of vanilla JS in one file, with synchronous in-memory data, string-built HTML and no routing, types or modules ([FRONTEND_AUDIT](../FRONTEND_AUDIT.md)). It needs authentication with secure cookies, server-side privileged operations, real routing, and asynchronous data on every screen.

## Options

| Option                                                                                  | Pros                                                                                                                                                                                                    | Cons                                                                                                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Keep vanilla JS, add Vercel functions + supabase-js                                  | Pixel-identical; smallest initial change                                                                                                                                                                | Tokens in localStorage (no SSR cookie support); every screen's data access must be rewritten anyway; no types; hard to test; technical debt grows |
| B. Vite + TypeScript SPA, modularize the existing code                                  | Moderate change                                                                                                                                                                                         | Still client-only auth; still needs separate serverless functions; no SSR protection                                                              |
| **C. Next.js 16 App Router + TypeScript, port screens reusing `styles.css` and markup** | Official Supabase SSR pattern (httpOnly cookies, `proxy.ts`); server code for privileged ops on the same deployment; typed; testable; first-class Vercel support; the prototype's own docs recommend it | Re-implementation effort per screen; requires visual regression discipline                                                                        |

## Decision (proposed)

Option C. The CSS is ported verbatim, and components reproduce the prototype's markup and class names. Auth and user screens come first; business screens are ported module by module against the screenshot baseline. The prototype stays in `prototype/` as the reference.

## Consequences

Larger upfront effort than A, but no throwaway work: the data layer had to be rewritten in every option. The team must keep visual-regression tests green to honour the "preserve the design" rule.
