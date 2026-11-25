# FEAT-011: Functional Specification

| ID        | Requirement                                                                                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-011-01 | Services & pricing page (prototype `servicesPage()`): stats (active services, categories, average price in PKR), search, Export CSV, table (service, category, duration (+ buffer), price (+ deposit), resource needed, online booking, status, actions), empty state. |
| FR-011-02 | "Add service" / edit dialog (prototype `schema.services`): name, category (suggestions), price and deposit in PKR, duration, required resource, preparation and cleanup buffers, status (active/archived), online bookable, offering branches, description.            |
| FR-011-03 | Validation (D11-4/5, BR-WF-07) on the server and in the database; errors are shown in the dialog without losing input.                                                                                                                                                 |
| FR-011-04 | Delete (trash): unreferenced services are deleted; referenced services are archived (D11-7). A confirmation dialog explains this.                                                                                                                                      |
| FR-011-05 | Rooms & resources page (prototype `resourcesPage()`): stats (bookable resources, available now, out of service), search, Export CSV, table (resource (+ notes), type, branch, capacity, status, action), empty state.                                                  |
| FR-011-06 | "Add resource" / "Manage" dialog (prototype `schema.resources`): name, type, assigned branch (only branches the editor manages), capacity, status (active/maintenance/retired), maintenance notes; delete with the same rule as services (retire when referenced).     |
| FR-011-07 | Read-only viewers (D11-1) see the pages without add/edit/delete controls; branch-scoped managers see "View only" on rows outside their scope (D11-3, D11-6). Others get the standard no-access page.                                                                   |
| FR-011-08 | Every create, update, archive, restore, retire and delete is audited with actor, tenant and before/after values.                                                                                                                                                       |
| FR-011-09 | Typed read helpers in `src/modules/catalog/` give FEAT-014 services with duration, buffers, branches and requirements, and resources by branch.                                                                                                                        |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-011-01 | Given a Business Admin, when they add a service with price "8,500.50", then it is stored as 850050 paisa with its branches and requirement, shown as "Rs 8,500.50", and audited. |
| AC-011-02 | Given an existing service, when the admin edits it with the current version, then the change is saved and the version increases; with a stale version it is refused.             |
| AC-011-03 | Given invalid input (duration 33 or 605, price with 3 decimals, deposit above price, no branch), when saving, then it is refused with a clear message.                           |
| AC-011-04 | Given a receptionist, when they open Services & pricing, then they see services and prices but no add/edit/delete; the write functions refuse them.                              |
| AC-011-05 | Given a member of another business, when they query or call the functions for this business's services/resources, then they see nothing and are refused.                         |
| AC-011-06 | Given a Branch Manager, when they add a resource to their branch, then it is created and audited.                                                                                |
| AC-011-07 | Given a Branch Manager or receptionist of branch A, when they list resources, then they see only branch A's; they cannot create, move or remove resources of branch B.           |
| AC-011-08 | Given a service/resource no booking refers to, when it is deleted, then it is removed; when bookings refer to it, then it is archived/retired instead.                           |
| AC-011-09 | Every successful change writes `service.*` / `resource.*` audit events.                                                                                                          |
