# Pilot acceptance checklist (staging)

A business user walks through one working day on staging before the pilot goes to production. It takes about an hour. Record each step as **Pass**, **Fail** (with what happened) or **Skipped** (with why) in the last column, then attach the completed table to the release approval. Synthetic data only: never enter a real customer's details on staging.

Staging: https://serviceops-staging.vercel.app

## Before you start (Platform Administrator)

1. Sign in with the platform administrator account and complete the authenticator (TOTP) step.
2. Open **Platform Console → Staging test users** and generate the test accounts. Each password is shown once: copy it to a password manager, not to chat or email.
3. The accounts cover Business Admin, Branch Manager, Receptionist, Cashier, Service Provider and Mobile Booking Agent across the synthetic businesses. Use a private browser window per account so sessions do not mix.
4. Refunds need a second factor: the Cashier (or Business Admin) enrolls an authenticator app at first refund.

## Checklist

| #   | Who                  | Step                                                                                                                                                             | Expected                                                                                                                                 | Result |
| --- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Business Admin       | Sign in; open **Services & pricing**, add a 30-minute service at one branch with a price                                                                         | Service appears in the list and the booking form at that branch                                                                          |        |
| 2   | Business Admin       | **Team & users**: add two providers to the branch; **Rosters & leave**: give one 09:00–13:00 and the other 13:00–20:00 on today and tomorrow                     | Rosters saved                                                                                                                            |        |
| 3   | Receptionist         | **New booking** (top bar): search a customer by phone (or add one), choose the service; check **Free times** for tomorrow                                        | Each provider shows only times inside their roster; picking a time fills the provider and time                                           |        |
| 4   | Receptionist         | Confirm the booking; book a second customer at the same provider and time                                                                                        | First booking saved; the second is refused with "already has an overlapping booking" and the time is no longer offered                   |        |
| 5   | Receptionist         | **Appointments**: **Move** tomorrow's booking to the other provider at a time inside their roster                                                                | "Appointment moved"; the row shows the new provider and time                                                                             |        |
| 6   | Receptionist         | Try to check in tomorrow's booking                                                                                                                               | No **Check in** button for a future day                                                                                                  |        |
| 7   | Receptionist         | Book a customer for **today** a little after now; **Front desk**: **Check in**, then **Undo check-in**, then **Check in** again, **Start service**, **Complete** | Each step moves the status; the "To check in today" count goes down                                                                      |        |
| 8   | Cashier              | **Payments & invoices** (or the booking's payment action): record a cash payment for the completed booking                                                       | Invoice shows paid; the payment appears in today's cash                                                                                  |        |
| 9   | Receptionist         | Take a payment on another of tomorrow's bookings, then **Cancel** it                                                                                             | The confirmation says the amount was paid and must be refunded from Payments & invoices; after cancelling, the payment is still recorded |        |
| 10  | Cashier              | **Payments & invoices**: refund that payment in full (authenticator required)                                                                                    | Refund recorded; the cancelled booking no longer shows as owed                                                                           |        |
| 11  | Receptionist         | Book a customer that started a few minutes ago; mark **No-show** (confirm), then **Restore**                                                                     | No-show needs confirmation; Restore brings it back to confirmed the same day                                                             |        |
| 12  | Service Provider     | Request leave for tomorrow covering a booked time                                                                                                                | Request saved as pending                                                                                                                 |        |
| 13  | Branch Manager       | Approve that leave request                                                                                                                                       | Refused: it lists the booking times that would fall outside working time; after moving or cancelling them, approval succeeds             |        |
| 14  | Service Provider     | Open **Appointments** and **Calendar**                                                                                                                           | Sees only their own appointments; booking for themselves only                                                                            |        |
| 15  | Mobile Booking Agent | Sign in on a phone; make a booking                                                                                                                               | Mobile booking screen only; no finance or management pages                                                                               |        |
| 16  | Cashier              | **Payments & invoices → Close cash day** with the counted cash                                                                                                   | Expected cash matches payments minus cash refunds; a difference needs a note                                                             |        |
| 17  | Business Admin       | **Team & users**: invite a new staff email (uses the staging email setup)                                                                                        | Invitation listed; email delivery depends on D-08 (Resend). Note "Skipped: email" if not configured                                      |        |
| 18  | Business Admin       | **Activity & audit**: review today's activity                                                                                                                    | Bookings, moves, cancellations, payments, refunds and leave decisions are listed with who did them                                       |        |
| 19  | Any user             | Sign out in one window, then refresh a page in another window of the same account                                                                                | Signed-out session can no longer reach protected data (refresh may need a moment)                                                        |        |
| 20  | Any user             | Use the app on a phone for steps 3 and 7                                                                                                                         | Screens are usable without horizontal scrolling                                                                                          |        |

## Sign-off

| Role                    | Name | Date | Decision (accept / accept with notes / reject) | Notes |
| ----------------------- | ---- | ---- | ---------------------------------------------- | ----- |
| Product Owner           |      |      |                                                |       |
| Pilot business operator |      |      |                                                |       |

Failures go to `docs/KNOWN_ISSUES.md` or a GitHub issue before the release decision.
