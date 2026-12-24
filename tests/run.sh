#!/bin/sh
# Runs the pure-JS tests with macOS JavaScriptCore (no Node needed).
cd "$(dirname "$0")/.." || exit 1
for t in tests/*.test.js; do
  { echo 'var window = this;'; cat traffic.js; echo; cat "$t"; } > "${TMPDIR:-/tmp}/llt-test.js"
  out=$(osascript -l JavaScript "${TMPDIR:-/tmp}/llt-test.js" 2>&1)
  echo "$out"
  echo "$out" | tail -1 | grep -q '^PASS [0-9]* / FAIL 0$' || exit 1
done
python3 -I tests/test_bake_roads.py || exit 1
python3 -I tests/test_record_delays.py || exit 1
