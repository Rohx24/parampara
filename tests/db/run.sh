#!/usr/bin/env bash
# Runs the access rules against a throwaway Postgres. Never touches a real database.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
dir="$(mktemp -d /tmp/bbdb.XXXXXX)"
trap 'pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
export LC_ALL=C
initdb -D "$dir/data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
run() { psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U postgres -d postgres "$@"; }
run -f "$root/tests/db/before.sql" -f "$root/supabase/parampara_schema.sql" -f "$root/tests/db/old_data.sql"
run -f "$root/supabase/migrations/20261223000000_lock_down_access.sql"
run -f "$root/supabase/migrations/20261223000000_lock_down_access.sql" # must be repeatable
run -f "$root/tests/db/access.sql" >/dev/null
echo "Database access tests passed"
