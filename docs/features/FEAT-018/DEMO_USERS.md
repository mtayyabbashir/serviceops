# Synthetic staging test accounts

The protected Platform Console → **Staging test users** page can generate all nine
role-based accounts once an administrator has enrolled TOTP. It uses Supabase Auth Admin
(server-side only), generates a unique random password per user and grants a pre-approved
system role through a verified AAL2 Supabase RPC.

The action requires BOTH explicit feature flags:

- Vercel server-only env: `ALLOW_STAGING_DEMO_USERS=true`
- Supabase private setting: `demo_provisioning_enabled=true`

It also requires the configured canonical app URL to match
`https://serviceops-staging.vercel.app`. Production and other domains are disabled.
Never point this at a database with real customer information.

The screen returns each temporary password one time to the currently authenticated
Platform Administrator. Passwords are not stored in the client beyond the current
React component state and do not appear in audit logs or GitHub. Clicking Rotate changes
only that synthetic test account's password.

The nine personas cover all six built-in business roles across the existing three
synthetic business tenants. The current confirmed administrator already has Platform
Admin access; it is not duplicated with a shared test account.

Safety limits: test email suffix `.test`, verified Auth `app_metadata.is_demo`,
role-key allowlist, per-tenant demo-user cap, rate limits, and second-factor requirement.
