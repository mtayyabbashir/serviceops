# FEAT-017 — Test cases

1. Sign in as Business Admin with mandatory MFA verified; visit workspace overview and verify counts match actual tenant rows and navigate via quick actions.
2. Add an active customer/service/staff record; refresh and confirm the corresponding count increments by one.
3. Create a confirmed appointment within 7 days; confirm upcoming count increments. Cancel it; confirm it no longer counts.
4. Sign in as branch-restricted receptionist; verify all counts only include rows their RLS policies permit and no data from other branches or businesses.
5. Sign in as service provider with own-appointments permission; verify the upcoming count reflects only appointments visible to that user.
6. Sign in as mobile booking agent; verify no customer or appointment aggregate is requested, only Create Booking and Profile links appear.
7. Verify no direct URL gives access without membership/MFA; changing tenant slug must not reveal data.
8. When metrics table access errors, the page must fail closed rather than show misleading zero totals.
9. Check desktop/mobile layout and keyboard accessibility of quick-action links.

Note: these are intended test cases, not recorded results.
