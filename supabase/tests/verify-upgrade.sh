#!/usr/bin/env bash
# Requires an EMPTY local test database and a PostgreSQL superuser. Never target Supabase.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${PGHOST:-}" in ''|/*|localhost|127.0.0.1) ;; *) echo "Use disposable local PostgreSQL only";exit 1;; esac
case "${PGDATABASE:-}" in upgrade|milk_upgrade_test) ;; *) echo "Expected PGDATABASE=milk_upgrade_test";exit 1;; esac
run_sql(){ psql -Xq -v ON_ERROR_STOP=1 -f "$1"; }
test "$(psql -XtA -c "select count(*) from pg_tables where schemaname in ('public','auth')")" = 0
run_sql tests/shim.sql
for migration in migrations/*.sql; do
 if [[ "$migration" == migrations/011* ]];then run_sql checks/reconcile.sql; run_sql checks/before_011.sql; fi
 run_sql "$migration"
done
for test_case in tests/upgrade*.sql;do run_sql "$test_case";done
bash tests/last_packet.sh
run_sql checks/after_017.sql
run_sql checks/reconcile.sql
run_sql tests/scale.sql
