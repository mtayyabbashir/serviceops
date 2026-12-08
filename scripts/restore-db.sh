#!/usr/bin/env bash
# Restore an encrypted backup made by scripts/backup-db.sh into an EMPTY Supabase project (never into a
# project that holds data). Run by an operator, not by CI.
#
# Usage: RESTORE_DB_URL=<empty target URL> AGE_IDENTITY=<path to private key> scripts/restore-db.sh <file.tar.gz.age>
set -euo pipefail
file="${1:?usage: scripts/restore-db.sh <backup.tar.gz.age>}"
: "${RESTORE_DB_URL:?RESTORE_DB_URL (empty target database) is required}"
: "${AGE_IDENTITY:?AGE_IDENTITY (age private key file) is required}"
work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

age -d -i "$AGE_IDENTITY" "$file" | tar -xzf - -C "$work"
(cd "$work" && sha256sum -c --quiet SHA256SUMS)
echo "backup created at $(cat "$work/CREATED_AT")"

n="$(psql "$RESTORE_DB_URL" -X -At -c "select count(*) from information_schema.tables where table_schema = 'public'")" ||
  { echo "cannot connect to the target database" >&2; exit 4; }
if [ "$n" != 0 ]; then
  echo "refusing: the target already has tables in public; restore only into an empty project" >&2
  exit 3
fi

psql "$RESTORE_DB_URL" -X -q --single-transaction -v ON_ERROR_STOP=1 \
  -f "$work/roles.sql" -f "$work/schema.sql" -f "$work/migrations_schema.sql" \
  -c 'SET session_replication_role = replica' -f "$work/data.sql"
# Scheduled jobs come back PAUSED: workers (e.g. workflow_process every minute) must not start before the
# operator has checked queues and idempotency (incident plan). Enable them with cron.alter_job(..., active := true).
psql "$RESTORE_DB_URL" -X -q -v ON_ERROR_STOP=1 --single-transaction \
  -c 'create extension if not exists pg_cron with schema pg_catalog' -f "$work/cron.sql" \
  -c 'select cron.alter_job(jobid, active := false) from cron.job' >/dev/null
cp "$work/cron.sql" "${RESTORE_CRON_COPY:-./restored-cron-jobs.sql}"
echo "restored: $(psql "$RESTORE_DB_URL" -X -At -c "select count(*) from supabase_migrations.schema_migrations") migrations, $(psql "$RESTORE_DB_URL" -X -At -c "select count(*) from cron.job") cron jobs (all paused; original states in ${RESTORE_CRON_COPY:-./restored-cron-jobs.sql})"
