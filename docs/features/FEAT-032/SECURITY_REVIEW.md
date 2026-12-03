# Security review

No anonymous reads or direct authenticated writes. Five tables RLS enabled. Scoped RPC explicitly checks permissions; private trigger helpers not executable by authenticated; all definer search paths empty. Advisor flags private requests no-policy (intentional) and authenticated definer RPC (review required). No free-text patient data in checklist. Administrative consent confirmation does not establish legal/clinical consent. Cross-tenant test passed; branch-scoped denial and integration paths require further independent verification.
