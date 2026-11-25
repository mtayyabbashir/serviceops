# Contributing

1. Read [AGENTS.md](AGENTS.md) and [docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md).
2. Branch from `main`: `feat/FEAT-xxx-short-name`, `fix/...`, `chore/...`.
3. Conventional Commits (`feat(auth): add login form validation`). Small, logical commits.
4. Before pushing: `pnpm lint && pnpm typecheck && pnpm test` (plus `pnpm test:db` / `pnpm test:e2e` when touching the DB or flows).
5. Open a PR using the template; link the feature ID; attach verification evidence.
6. Never commit secrets, `.env*` files (except `.env.example`), local databases or generated caches.
