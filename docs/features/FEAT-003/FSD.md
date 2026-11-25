# FEAT-003: Functional Specification (increment 3a)

| ID        | Requirement                                                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-003-01 | Signed-out visitors opening any `/app` page are sent to `/login`, keeping where they were going (`next`).                                                 |
| FR-003-02 | Login takes an email and password, has show/hide password, a "Forgot password?" link, loading state and accessible errors.                                |
| FR-003-03 | Wrong email or password shows one generic message; too many attempts shows a rate-limit message. Neither reveals whether the account exists.              |
| FR-003-04 | After login the person goes to `next` if it is a safe in-app path, else to their workspace.                                                               |
| FR-003-05 | Landing: one active business → its overview; several → choose-business page; none → account-unavailable page.                                             |
| FR-003-06 | The workspace shows the real business (name, industry, plan) and the person's name and role, and the navigation shows only items their permissions allow. |
| FR-003-07 | Opening another business's workspace URL, or one where access is suspended, does not show it (not found / account unavailable).                           |
| FR-003-08 | Opening a section the person may not use shows an unauthorized page in the workspace.                                                                     |
| FR-003-09 | Logout (POST) ends the session and returns to login with a "signed out" notice.                                                                           |
| FR-003-10 | Every page carries a nonce-based Content-Security-Policy.                                                                                                 |
| FR-003-11 | Login successes and failures are audited (email stored only as a hash).                                                                                   |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-003-01 | Given I am signed out, when I open `/app/elmwood-dental/customers`, then I land on `/login?next=%2Fapp%2Felmwood-dental%2Fcustomers`.           |
| AC-003-02 | Given a wrong password, or an unknown email, then the same message "Email or password is incorrect" appears.                                    |
| AC-003-03 | Given 5 failed attempts for one email within 15 minutes, then the next attempt shows "Too many attempts" without contacting Supabase Auth.      |
| AC-003-04 | Given valid credentials and a safe `next`, then I land on `next`; with `next=//evil.example` or `https://evil.example`, I land on my workspace. |
| AC-003-05 | Given the Elmwood owner, then the workspace shows "Elmwood Dental Studio", "Hassan Malik", "Business Admin" and the full menu.                  |
| AC-003-06 | Given the Elmwood receptionist, then "Team & users" and "Business settings" are absent and "Front desk" is present.                             |
| AC-003-07 | Given the Elmwood owner opens `/app/aura-skin`, then the page is not found.                                                                     |
| AC-003-08 | Given a suspended member signs in, then they land on the account-unavailable page.                                                              |
| AC-003-09 | Given a member of two businesses signs in, then they see the choose-business page listing both.                                                 |
| AC-003-10 | Given I sign out, then I am on `/login` with "You have been signed out", and `/app` sends me back to login.                                     |
| AC-003-11 | Given any page, then the response has a CSP with a per-request nonce, `frame-ancestors 'none'` and `object-src 'none'`.                         |
| AC-003-12 | The login page has no serious or critical accessibility violations at desktop and mobile sizes.                                                 |
