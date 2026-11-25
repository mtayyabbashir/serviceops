# ServiceOps v1.2 — User, Role & Mobile Booking Enhancements

## Current application changes
- Existing **Team & users** manages staff accounts and role assignment, including custom tenant roles.
- **Roles & permissions** now provides a functional custom role CRUD interface, permission assignment, branch/organization scoping, standard/mobile-first workspace modes and system-role templates.
- **Mobile Booking Agent** ships as a protected least-privilege example.
- Demo user **Amna Tariq** can be selected through Team & Users → eye (Preview as user) or the role switcher.
- Mobile-first quick booking shows an oversized booking CTA, limited overview and no back-office navigation. It uses the existing customer phone lookup, inline creation, availability engine and demo WhatsApp log.
- Role changes affect demo navigation and a set of client-side action guards.

## Production requirements
The frontend is **not authentication or authorization**. Every backend endpoint must enforce tenant- and branch-scoped RBAC/ABAC, validate the user identity, verify object access, and audit role changes. Do not rely on hiding desktop controls for security.

## Product-design decision
Role defines authorization. `viewMode` selects UI ergonomics. A mobile device must not automatically alter the user's role or permissions.
