#!/usr/bin/env bash
# Seed a short code, run the k6 redirect test, and print a RESULTS.md-ready row.
# Usage: loadtests/run_k6.sh   (stack must be up, rate limits set to 0)
# Every run is kept: docs/test_results/k6_<timestamp>_<sha>.{json,out} (override dir with K6_OUT_DIR).
# Optional: LOADGEN_CPUS=10,11 pins k6 to those host CPUs.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${K6_OUT_DIR:-docs/test_results}"
mkdir -p "$OUT"
SC=$(python seed.py | tail -1)
SHA=$(git rev-parse --short HEAD)
TAG="$(date +%Y-%m-%d-%Hh%M)_$SHA"
${LOADGEN_CPUS:+taskset -c "$LOADGEN_CPUS"} k6 run -q --summary-export="$OUT/k6_$TAG.json" -e SHORT_CODE="$SC" loadtests/redirect_test.js >"$OUT/k6_$TAG.out" 2>&1 || true
python3 - "$OUT/k6_$TAG.json" "$SHA" <<'PY'
import json, sys, datetime
m = json.load(open(sys.argv[1]))["metrics"]; d = m["http_req_duration"]; n = m["http_reqs"]["count"]
f = m["http_req_failed"]["fails"] if False else m["http_req_failed"]["passes"]
fmt = lambda v: f"{v:.0f}ms" if v < 1000 else f"{v/1000:.2f}s"
print(f"file={sys.argv[1]} sha={sys.argv[2]} reqs={n} rps={m['http_reqs']['rate']:.1f} p50={fmt(d['med'])} p95={fmt(d['p(95)'])} max={fmt(d['max'])} failed={f}")
for k in ("status_503", "status_429", "status_500", "status_502", "status_504", "status_other_5xx", "status_0_network_error"):
    if k in m: print(f"  {k}={m[k]['count']}")
PY
