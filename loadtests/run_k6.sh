#!/usr/bin/env bash
# Seed a short code, run the k6 redirect test, and print a RESULTS.md-ready row.
# Usage: loadtests/run_k6.sh   (stack must be up, rate limits set to 0)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${K6_OUT_DIR:-/tmp}"
SC=$(python seed.py | tail -1)
SHA=$(git rev-parse --short HEAD)
k6 run -q --summary-export="$OUT/k6-$SHA.json" -e SHORT_CODE="$SC" loadtests/redirect_test.js >"$OUT/k6-$SHA.out" 2>&1 || true
python3 - "$OUT/k6-$SHA.json" "$SHA" <<'PY'
import json, sys, datetime
m = json.load(open(sys.argv[1]))["metrics"]; d = m["http_req_duration"]; n = m["http_reqs"]["count"]
f = m["http_req_failed"]["fails"] if False else m["http_req_failed"]["passes"]
fmt = lambda v: f"{v:.0f}ms" if v < 1000 else f"{v/1000:.2f}s"
print(f"sha={sys.argv[2]} reqs={n} rps={m['http_reqs']['rate']:.1f} p50={fmt(d['med'])} p95={fmt(d['p(95)'])} max={fmt(d['max'])} failed={f}")
for k in ("status_503", "status_429", "status_500", "status_502", "status_504", "status_other_5xx", "status_0_network_error"):
    if k in m: print(f"  {k}={m[k]['count']}")
PY
