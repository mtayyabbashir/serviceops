# FEAT-006: Verification (Stage 7, local)

Local stack `serviceops_f006` (ports +3000), app at `http://127.0.0.1:3400` (`pnpm env:local http://127.0.0.1:3400`, `pnpm build`), after merging the FEAT-007 review fixes (`d4324d7`) and a fresh `pnpm db:reset`. All email went to the local Mailpit; nothing was sent to real people.

| Command                                                                                                                                    | Result                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec prettier --check .`, `pnpm lint`, `pnpm typecheck`                                                                              | clean                                                                                                                                                                        |
| `pnpm test`                                                                                                                                | 14 files, 174 tests passed (new `invitations.test.ts`)                                                                                                                       |
| `pnpm test:db`                                                                                                                             | 12 files, 410 tests passed (new `090_invitations`: 76)                                                                                                                       |
| `E2E_DOCKER_REUSE_HOST=1 E2E_PORT=3400 E2E_DB_URL=…:57322 E2E_MAILPIT_URL=…:57324 MAILPIT_URL=…:57324 scripts/e2e-docker.sh` (whole suite) | 112 passed, 12 skipped, 0 failed (6.1 min). Skips are pre-existing single-project tests (email, platform, shell). `invitations.spec.ts`: 10/10 (5 tests × desktop + mobile). |

An earlier whole-suite run failed AC-006-06 on both projects: the reused address `invitee.existing.*@aura.test` still had the previous run's (now invalid) email in Mailpit. Fixed by clearing that mailbox before inviting; the spec and then the whole suite passed afterwards.

## Mutation check

In one rolled-back psql transaction, `private.invitation_refusal` was replaced by a version without the "every permission of the role" and `business_admin` checks, then `090_invitations` was run in the same transaction: **7 of 76 failed** (tests 34–40: Branch Manager inviting a Business Admin, branch role with `role.manage`, `invitable_roles` scope ×2, branch-scoped listing ×2 because extra invitations were created, business_admin rule). The function was unchanged afterwards.

## Manual checks

- Admin `generateLink({ type: 'magiclink' })` + `verifyOtp` works locally with `enable_signup = false`; the session's `amr` is `otp`, and `updateUser({ password })` succeeds right after (with `secure_password_change = true`). Replaying the same link fails (`otp_expired`).
- `auth.admin.createUser` without a password stores an empty `encrypted_password`, which is how `needs_setup` is detected.

## Stage 8

Independent review pending.
