# ServiceOps Enterprise

Multi-tenant SaaS for appointment-based service businesses (clinics, salons, studios, sports facilities). Initial market: Lahore, Pakistan.

> **Status:** Phase 2, engineering foundation proposed and waiting for Product Owner approval. No backend exists yet. The original interactive prototype (v1.2) is preserved in [`prototype/`](prototype/) and can be run with `python3 prototype/run_demo.py`.

## Start here
| You are… | Read |
|---|---|
| Product Owner | [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md), [ROADMAP.md](ROADMAP.md) (decisions + costs) |
| An AI agent or developer | [AGENTS.md](AGENTS.md), then [PLAN.md](PLAN.md) |
| Reviewing security | [SECURITY.md](SECURITY.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) |

## Proposed stack
Next.js 16 + TypeScript on Vercel · Supabase (Postgres, Auth, Storage) · Resend · GitHub Actions · Supabase CLI + Docker for local development. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Local development
Setup commands will be live after Wave 0 (FEAT-001). Planned procedure: [docs/ENVIRONMENTS.md §3](docs/ENVIRONMENTS.md#3-local-setup-to-be-implemented-in-phase-3-step-1).

## Repository map
`prototype/` original UI (read-only) · `docs/` all specifications and decisions · `docs/baseline/` visual baseline of the prototype · `scripts/` tooling · `supabase/` migrations, tests, templates (Wave 1) · `.agents/skills`, `.claude/skills` AI workflows.
