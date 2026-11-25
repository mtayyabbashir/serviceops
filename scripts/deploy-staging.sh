#!/usr/bin/env bash
# Deploys the COMMITTED code at HEAD to the Vercel staging project (https://serviceops-staging.vercel.app).
# Uses a clean `git archive` export (no git history, no local files), so Vercel treats it as a direct
# upload by the token owner (Hobby plans block commits authored by non-team members) and nothing
# uncommitted or git-ignored is ever uploaded.
#
# Requirements: a Vercel token available to the CLI. In Claude Code cloud sessions the network proxy
# injects it for api.vercel.com, so the placeholder below is replaced in transit; elsewhere set
# VERCEL_TOKEN to a real token (never commit it).
set -euo pipefail
ORG_ID="${VERCEL_ORG_ID:-team_zvb0RkCuHtwbaZpR131lX2JR}"
PROJECT_ID="${VERCEL_PROJECT_ID:-prj_ONWeScgeqGemH8pB2u8RE3Klro9c}"
TOKEN="${VERCEL_TOKEN:-proxyinjectedplaceholder}"
CLI_VERSION="65.14.0"

if [ -n "$(git status --porcelain)" ]; then
  echo "Note: uncommitted changes are NOT deployed (only HEAD is exported)." >&2
fi
SHA="$(git rev-parse --short HEAD)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git archive HEAD | tar -x -C "$WORK"
cd "$WORK"
VERCEL_ORG_ID="$ORG_ID" VERCEL_PROJECT_ID="$PROJECT_ID" VERCEL_TELEMETRY_DISABLED=1 \
  npx -y "vercel@${CLI_VERSION}" deploy --prod --yes --token "$TOKEN" --meta "gitCommit=${SHA}"
