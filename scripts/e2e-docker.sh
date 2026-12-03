#!/usr/bin/env bash
# Runs the Playwright suite inside the official Playwright image (the same image CI uses), so visual
# snapshots render with identical fonts on every machine.
#
#   scripts/e2e-docker.sh                      # install + build + test inside Linux (works on macOS/Windows/Linux)
#   scripts/e2e-docker.sh --update-snapshots   # after an intentional visual change; review the diff
#   E2E_DOCKER_REUSE_HOST=1 scripts/e2e-docker.sh   # Linux hosts only: reuse host node_modules and .next build
#
# node_modules for the container lives in a named Docker volume, so host (e.g. macOS) binaries are never
# mixed with Linux ones. Output files are handed back to the calling user.
set -euo pipefail
IMAGE="mcr.microsoft.com/playwright:v1.65.1-noble"
HOST_UID="$(id -u 2>/dev/null || echo 0)"
HOST_GID="$(id -g 2>/dev/null || echo 0)"

# --network host: the app and tests reach the local Supabase stack on 127.0.0.1 (Linux; on Docker Desktop
# enable host networking in settings).
args=(--rm --ipc=host --init --network host -v "$PWD":/work -w /work -e CI="${CI:-}" -e HOME=/tmp -e NEXT_TELEMETRY_DISABLED=1 -e npm_config_store_dir=/tmp/pnpm-store)
# Pass through an outbound proxy and its CA when the host uses one (corporate networks, sandboxes).
# Parallel local stacks: app port, database and Mailpit URLs can be overridden (defaults in the tests).
for v in E2E_PORT E2E_DB_URL E2E_MAILPIT_URL; do
  [ -n "${!v:-}" ] && args+=(-e "$v")
done
for v in HTTPS_PROXY HTTP_PROXY NO_PROXY https_proxy http_proxy no_proxy; do
  [ -n "${!v:-}" ] && args+=(-e "$v")
done
# Parallel local stacks (shifted ports): app port, database and Mailpit URLs used by the tests and the app.
for v in E2E_PORT E2E_DB_URL E2E_MAILPIT_URL MAILPIT_URL; do
  [ -n "${!v:-}" ] && args+=(-e "$v")
done
if [ -n "${NODE_EXTRA_CA_CERTS:-}" ] && [ -f "$NODE_EXTRA_CA_CERTS" ]; then
  args+=(-v "$NODE_EXTRA_CA_CERTS":/tmp/extra-ca.crt:ro -e NODE_EXTRA_CA_CERTS=/tmp/extra-ca.crt)
fi

if [ "${E2E_DOCKER_REUSE_HOST:-}" = "1" ]; then
  steps="node_modules/.bin/playwright test --trace off $*"
else
  args+=(-v serviceops-e2e-node-modules:/work/node_modules)
  steps="corepack enable >/dev/null && CI=true pnpm install --frozen-lockfile && pnpm build && pnpm exec playwright test --trace off $*"
fi

status=0
docker run "${args[@]}" "$IMAGE" bash -c "$steps; s=\$?; chown -R $HOST_UID:$HOST_GID test-results playwright-report tests/e2e/__screenshots__ .next 2>/dev/null; exit \$s" || status=$?
exit $status
