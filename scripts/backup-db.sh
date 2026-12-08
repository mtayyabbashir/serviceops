#!/usr/bin/env bash
# Encrypted logical backup of a Supabase database: roles, schema and data (including auth users), as
# recommended for the Free plan, which has no managed backups. The archive is encrypted with `age` to a
# public key; only the holder of the matching private key (kept offline by the Product Owner) can read it.
#
# Env: BACKUP_DB_URL        database URL with password (secret; Supabase session pooler URL)
#      BACKUP_AGE_RECIPIENT age public key (age1...)
#      BACKUP_OUT_DIR       output directory (default: backup-out)
# Output: <out>/serviceops-<UTC stamp>.tar.gz.age. Never writes or prints plaintext outside a temp dir.
# Run only on single-tenant machines (GitHub-hosted runners or the operator's computer): the URL is passed
# to the Supabase CLI and psql as an argument.
set -euo pipefail
export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1
: "${BACKUP_DB_URL:?BACKUP_DB_URL is required}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT is required}"
case "$BACKUP_AGE_RECIPIENT" in age1*) ;; *) echo "BACKUP_AGE_RECIPIENT must be an age public key" >&2; exit 2 ;; esac
out="${BACKUP_OUT_DIR:-backup-out}"
mkdir -p "$out"
work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT
stamp="$(date -u +%Y%m%dT%H%M%SZ)"

dump() { pnpm exec supabase db dump --remote="$BACKUP_DB_URL" "$@" >/dev/null; }
dump --role-only -f "$work/roles.sql"
dump -f "$work/schema.sql"
# The migration-history schema is not in the default schema dump; a fresh project does not have it.
dump --schema supabase_migrations -f "$work/migrations_schema.sql"
# Data of the schemas ServiceOps owns (Storage is unused; Supabase-internal schemas are recreated by
# the platform). supabase_migrations keeps the applied-migration history for `supabase db push`.
dump --data-only --use-copy --schema auth,public,private,supabase_migrations -f "$work/data.sql"
# pg_cron jobs (created by migrations) as re-runnable cron.schedule calls.
psql "$BACKUP_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c \
  "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) || case when not active then format(' select cron.alter_job((select jobid from cron.job where jobname = %L), active := false);', jobname) else '' end from cron.job order by jobname" \
  > "$work/cron.sql"

for f in roles schema migrations_schema data; do
  [ -s "$work/$f.sql" ] || { echo "empty $f dump" >&2; exit 1; }
done
(cd "$work" && sha256sum roles.sql schema.sql migrations_schema.sql data.sql cron.sql > SHA256SUMS && date -u +%FT%TZ > CREATED_AT)

# Encrypt inside the temp dir and move into place only on success, so a failure never leaves a partial file.
tar -C "$work" -czf - roles.sql schema.sql migrations_schema.sql data.sql cron.sql SHA256SUMS CREATED_AT |
  age -r "$BACKUP_AGE_RECIPIENT" -o "$work/backup.age"
mv "$work/backup.age" "$out/serviceops-$stamp.tar.gz.age"
echo "backup: $out/serviceops-$stamp.tar.gz.age ($(du -h "$out/serviceops-$stamp.tar.gz.age" | cut -f1))"
