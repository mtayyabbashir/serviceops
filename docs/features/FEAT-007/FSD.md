# FEAT-007: Functional Specification

| ID        | Requirement                                                                                                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-007-02 | Trusted server code queues a templated email for one recipient with an idempotency key; queueing again with the same key returns the same message and never sends twice.           |
| FR-007-03 | Templates: a system notice (heading, message, optional business name) and the staff invitation (business, inviter, role, accept link, expiry in Pakistan time, optional message).  |
| FR-007-04 | A worker delivers due messages in small batches, retries temporary failures with backoff (D7-4), and marks permanent failures; the route is protected by `CRON_SECRET`.            |
| FR-007-05 | Resend webhooks update delivery status (`delivered`, `delayed`, `bounced`, `complained`, `failed`, `suppressed`) after signature verification; replays and old events are ignored. |
| FR-007-06 | Hard bounces and complaints add the address to the suppression list; suppressed addresses are never sent to.                                                                       |
| FR-007-07 | Non-production environments only send to allow-listed recipients (D7-5); local development delivers to Mailpit.                                                                    |
| FR-007-08 | Delivery metadata is kept 180 days; bodies, links and tokens are never stored after sending.                                                                                       |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-007-01 | Given a queued email, when the worker runs locally, then it arrives in Mailpit once, with escaped content, and its variables are deleted.                                      |
| AC-007-02 | Given the same idempotency key twice, when queued, then one message exists; with another recipient, the second call is refused.                                                |
| AC-007-03 | Given a temporary provider error, when delivery fails, then the message is retried after 1 minute; after the 6th attempt it is `failed` and audited.                           |
| AC-007-04 | Given two workers, when they claim at the same time, then no message is claimed twice; a crashed worker's message is reclaimed after its lease.                                |
| AC-007-05 | Given a webhook with a missing, forged or 6-minute-old signature, then it is refused (401) and audited; a valid one is stored once per `svix-id`.                              |
| AC-007-06 | Given `delivered` then a late `delayed`, then the status stays `delivered`; `complained` and hard `bounced` suppress the address.                                              |
| AC-007-07 | Given an empty allow-list and the Resend provider, when sending to any address, then nothing is sent and the message fails `recipient_not_allowed`.                            |
| AC-007-08 | Given anon or a signed-in user, when they call any email function or write any email table, then it is refused; a business admin sees only their business's invitation status. |
| AC-007-09 | Given a request without `Bearer CRON_SECRET`, when it calls the worker route, then 401.                                                                                        |
