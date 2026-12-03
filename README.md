# ServiceOps Enterprise

Multi-tenant SaaS for appointment-based service businesses (clinics, salons, studios, sports facilities). Initial market: Lahore, Pakistan.

> **Status:** The enterprise modules are in release verification. Canonical staging serves the password recovery hotfix. See the [release handover](docs/RELEASE_HANDOVER.md) and [operations runbook](docs/operations-runbook.md). The original v1.2 prototype is preserved in [`prototype/`](prototype/) and runs with `python3 prototype/run_demo.py`.

## Start here

| You are…                 | Read                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| Product Owner            | [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md), [ROADMAP.md](ROADMAP.md) (decisions + costs) |
| An AI agent or developer | [AGENTS.md](AGENTS.md), then [PLAN.md](PLAN.md)                                                  |
| Reviewing security       | [SECURITY.md](SECURITY.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)                         |

## Proposed stack

Next.js 16 + TypeScript on Vercel · Supabase (Postgres, Auth, Storage) · Resend · GitHub Actions · Supabase CLI + Docker for local development. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Local development

Prerequisites: Docker, Node 22, `corepack enable` (for pnpm). Full guide: [docs/ENVIRONMENTS.md §3](docs/ENVIRONMENTS.md#3-local-setup).

```bash
pnpm install
pnpm db:start                        # local Supabase in Docker (Studio :54323, Mailpit :54324)
pnpm dev                             # http://localhost:3000 → foundation preview workspace
pnpm check                           # format, lint, typecheck, unit tests
pnpm test:db                         # pgTAP database tests
pnpm build && pnpm test:e2e:docker   # browser tests in the CI image
```

## Repository map

`prototype/` original UI (read-only) · `docs/` all specifications and decisions · `docs/baseline/` visual baseline of the prototype · `scripts/` tooling · `supabase/` migrations, tests, templates (Wave 1) · `.agents/skills`, `.claude/skills` AI workflows.
