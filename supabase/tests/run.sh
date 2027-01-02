#!/usr/bin/env bash
# Runs migrations 001-010 + behavioural tests on a LOCAL PostgreSQL with a Supabase shim. Usage: sudo bash supabase/tests/run.sh
set -e; D="$(cd "$(dirname "$0")/.." && pwd)"; T=$(mktemp -d); cp -r "$D"/. "$T"/; chmod -R a+rX "$T"; D="$T"; P="su postgres -c"
$P "psql -q -c 'drop database if exists mmtest' -c 'create database mmtest'" 2>/dev/null
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/shim.sql"
for f in 001_schema_and_rls 002_demo_batches 003_monthly_billing 004_stage5_hardening 005_packet_only_demo_seed 006_delivery_workflow 007_product_price_history 008_delivery_billing_lock 009_delivery_corrections 010_route_plans; do $P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/migrations/$f.sql"; echo "applied $f"; done
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/stage5.sql"
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/demo005.sql"
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/phase2.sql"
bash "$D/tests/concurrency.sh"
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/phase3.sql"
bash "$D/tests/price_race.sh"
bash "$D/tests/bill_race.sh"
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/corrections.sql"
bash "$D/tests/correction_race.sh"
$P "psql -q -d mmtest -v ON_ERROR_STOP=1 -f $D/tests/route.sql"
