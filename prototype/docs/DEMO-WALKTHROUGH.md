# ServiceOps — Role-based demonstration walkthrough

## Scenario A — SaaS admin onboards an organization

1. Click the top-right user avatar → **SaaS Platform Admin**.
2. Go to **Business directory**, review the three seeded organizations and their subscription tier/status.
3. Click **Onboard new business**.
4. Complete organization identity (name, industry, owner, email), first branch (address, hours, pricing plan), and starter service/resource.
5. Finish: the newly created business is provisioned in browser state and your view changes to its Business Admin workspace.
6. Add a customer and create the business's first appointment. The new tenant has no imported customers or transactions by default.

## Scenario B — Business admin configures operations

1. As Business Admin, visit **Services & pricing** and create/edit a service (duration, buffer, price, required resource).
2. Under **Team & users**, add an employee, role, branch, specialty and shift hours.
3. Under **Rooms & resources**, create a bookable chair/room/equipment with a type matching the service.
4. Add a customer record.
5. Open **Scheduling calendar** or **Appointments** and create a visit.
6. Try booking the same provider and resource at overlapping times — the demo refuses conflicting allocations.
7. Request and approve staff leave, then retry a booking on the leave date to see the availability check.

## Scenario C — Receptionist manages today's clinic

1. Select **Receptionist** from the role menu.
2. Open **Front desk**.
3. Find a confirmed appointment, click **Check in**, then **Start service**, then **Complete visit**.
4. Select a customer and review their history. Add a lead under **Enquiries** and move it through the sales pipeline.
5. Pending and completed bookings are visible in **Appointments**, subject to the role scope.

## Scenario D — Employee views assigned work

1. Select **Service Provider**.
2. Open **My appointments** and **My calendar**. The appointment and customer lists are scoped to the simulated assigned provider.
3. Under **My schedule**, review shifts and request leave.
4. Under **My tasks**, view assigned tasks and mark work complete.
5. The employee has no UI entry point for business settings, subscriptions or the platform admin console.

## Scenario E — Cashier completes checkout

1. Select **Cashier** and open **Front desk** or **Payments & invoices**.
2. Complete a service with a booking-enabled role if needed, then return to the Cashier.
3. Click checkout on a completed visit, choose a payment method and record a receipt.
4. View the payment log, issue a simulated refund, or record a prepaid-package sale.
5. Under **Inventory**, create a purchase order and click **Receive** to add stock.

## Scenario F — Customer self-service

1. Select **Customer**.
2. View **My overview**, **My appointments** and **My packages**.
3. Under **Book an appointment**, select service, branch, provider (optional), date and time.
4. Confirm the appointment. It immediately appears under **My appointments** in the demo.
5. Reschedule or cancel a pending/confirmed appointment if permitted by the configured cancellation notice window.

## Scenario G — Full-scale scope visualization

1. As Business Admin or Platform Admin, open **Product blueprint**.
2. Review all 227 cataloged features with filters for business domain and release (Foundation, Growth, Scale).
3. Open the **Process explorer** for 97 process definitions. Each includes actor, trigger, sequence, outcome and exceptions.
4. Open **Business rules** for 55 controls.
5. Open **Industry extensions** as Business Admin to review 12 vertical packs. Pack toggles are previews only; no new specialist backend is installed.
6. Open **Permission matrix** to review intended access by persona.

## Demo caveat

All initial data is fictional. Money, customer notifications and external integrations are simulations. Use realistic synthetic data only, not real patients or customer identifiers.
