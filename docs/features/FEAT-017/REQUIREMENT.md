# FEAT-017 — Requirements

**Objective:** the business landing page must accurately reflect implemented functionality instead of showing obsolete engineering wave/progress information.

## Acceptance criteria

1. Verified business members see the current business name and role and no roadmap placeholder.
2. Appointment viewers see the number of eligible appointments starting in the next 7 days, limited to rows allowed by RLS and tenant membership; cancelled, no-show and completed records are not counted.
3. Customer directory readers see active customer count; staff viewers see active staff count; service catalogue readers see active service count.
4. Users without directory-view privileges do not receive aggregate directory counts or hidden links.
5. Booking-only mobile agents can access the Create Booking action but see no appointment or customer aggregate data.
6. Zero counts are displayed as zero, not imaginary demo totals.
7. Data loading errors are not silently misrepresented as zero; known endpoints retain server authorization and tenant checks.
8. Existing visual identity and accessibility are preserved.

## Out of scope

Graphical analytics, revenue forecasting, historical KPI trends, cross-tenant reporting, advanced filtering, cached aggregation and platform-wide statistics.
