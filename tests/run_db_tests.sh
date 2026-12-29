#!/usr/bin/env bash
# Database rule checks on a throwaway local Postgres:
#   PGHOST=127.0.0.1 PGUSER=tester PGPASSWORD=tester bash tests/run_db_tests.sh
set -euo pipefail
export PGTZ=Asia/Dubai   # site dates are Dubai dates; keeps current_date in step after 8 PM UTC
here="$(cd "$(dirname "$0")" && pwd)"; db="${TEST_DB:-wf_test}"
psql -X -q -d postgres -c "drop database if exists $db" -c "create database $db" >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -d $db"
$P -f "$here/supabase_shim.sql" >/dev/null
# Older Supabase projects (like the live one) give the app full rights on every new table; the setup must take them back.
$P -c "alter default privileges in schema public grant all on tables to anon, authenticated" >/dev/null
for i in 1 2; do out="$($P -f "$here/../sql/001_setup.sql" 2>&1)" || { echo "$out"; exit 1; }; done   # twice: it must be safe to re-run
echo "$out" | grep -q MISSING && { echo "$out"; echo "FAIL a setup check says MISSING"; exit 1; }
out="$($P -f "$here/db_tests.sql" 2>&1)" || { echo "$out"; exit 1; }
out2="$($P -f "$here/test_day.sql" 2>&1)" || { echo "$out2"; exit 1; }   # build 4.0: one realistic day, worked out by hand
out3="$($P -f "$here/gaps.sql" 2>&1)" || { echo "$out3"; exit 1; }   # build 4.8: sending with gaps, completing them, the direct labour report
out4="$($P -f "$here/rework.sql" 2>&1)" || { echo "$out4"; exit 1; }   # build 5.1: rework
out5="$($P -f "$here/board.sql" 2>&1)" || { echo "$out5"; exit 1; }   # build 5.2: the dashboard, the split of man-hours, the alert
out7="$($P -f "$here/norms.sql" 2>&1)" || { echo "$out7"; exit 1; }   # build 5.6: norms by crew and day
out6="$($P -f "$here/cleanup.sql" 2>&1)" || { echo "$out6"; exit 1; }   # build 5.4: the clean-up; empties a site, so it runs last
out="$out
$out2
$out3
$out4
$out5
$out7
$out6"
echo "$out" | grep -o 'RESULT|.*' | sed -E 's/^RESULT\|ok\|/ok   /; s/^RESULT\|FAIL\|/FAIL /'
n=$(echo "$out" | grep -c 'RESULT|'); bad=$(echo "$out" | grep -c 'RESULT|FAIL' || true)
echo "$((n - bad)) passed, $bad failed"; [ "$bad" = 0 ]
