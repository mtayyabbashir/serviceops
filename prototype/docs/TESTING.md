# Prototype validation report

## Test methods

1. JavaScript syntax validation with Node `--check`.
2. Dependency-free Node VM smoke test (`node tests/smoke.test.cjs`).
3. Headless Chromium test using Playwright's `set_content` injection, since this environment blocks browser navigation to localhost and `file://` URLs.
4. Manual visual inspection of screenshots at desktop and mobile sizes.

## Passed browser workflows

- Business admin home page loaded with dashboard data and no JavaScript exceptions.
- Appointment list and create-appointment modal opened.
- SaaS administrator role switch, business directory, and onboarding wizard completed; a fourth tenant was created.
- New customer added under the new tenant; customer count increased.
- Appointment created for a newly onboarded business; appointment count increased and the modal closed.
- Blueprint catalog rendered 227 features, 97 processes, and 55 business rules with category tabs.
- Employee role hides platform and team-administration navigation.
- Front-desk check-in → in-service → completed → checkout workflow recorded a new payment.
- Purchase order created and then received, updating stock.
- Customer package assigned; the entitlement count increased.
- Marketing campaign created and simulated; notification count increased.
- Branch manager role navigation was restricted; mobile menu opened successfully.
- Desktop dashboard, booking, tenant directory, calendar, customer portal, and mobile navigation screenshots generated.

## Known validation limits

- The sandbox Chrome policy blocked regular URL navigation, so the browser tests loaded the actual HTML/CSS/JavaScript directly into the page. This tests interactions and rendering, but not server routing or browser-origin storage persistence.
- The headless browser page used an `about:blank` origin, which restricted `localStorage`; the UI correctly fell back to current in-memory data and showed a warning toast. Running the project on a normal localhost origin allows standard localStorage when permitted by the browser.
- No backend load, race-condition, penetration, live integration, legal, payment-provider, or medical-data tests have been executed.

**Result:** Suitable as a testable UX prototype and engineering reference. Not certified or deployable for live operations.
