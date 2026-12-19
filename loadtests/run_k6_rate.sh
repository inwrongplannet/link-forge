#!/usr/bin/env bash
# Open-model redirect test at a fixed arrival rate. Usage: RATE=1000 loadtests/run_k6_rate.sh
# Optional: LOADGEN_CPUS=10,11 pins k6 to those host CPUs.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${K6_OUT_DIR:-docs/test_results}"; mkdir -p "$OUT"
RATE="${RATE:-1000}"
SC=$(python seed.py | tail -1); SHA=$(git rev-parse --short HEAD)
TAG="$(date +%Y-%m-%d-%Hh%M)_${SHA}_rate${RATE}"
${LOADGEN_CPUS:+taskset -c "$LOADGEN_CPUS"} k6 run -q --summary-export="$OUT/k6_$TAG.json" -e SHORT_CODE="$SC" -e RATE="$RATE" loadtests/redirect_rate_test.js >"$OUT/k6_$TAG.out" 2>&1 || true
python3 - "$OUT/k6_$TAG.json" "$RATE" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))["metrics"]; d = m["http_req_duration"]
fmt = lambda v: f"{v:.1f}ms" if v < 1000 else f"{v/1000:.2f}s"
print(f"rate={sys.argv[2]} reqs={int(m['http_reqs']['count'])} rps={m['http_reqs']['rate']:.1f} p50={fmt(d['med'])} p90={fmt(d['p(90)'])} p95={fmt(d['p(95)'])} max={fmt(d['max'])} failed={int(m['http_req_failed']['passes'])} dropped={int(m.get('dropped_iterations',{}).get('count',0))}")
PY
