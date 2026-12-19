#!/usr/bin/env bash
# Link-creation load test. Usage: VUS=32 loadtests/run_k6_create.sh   (API rate limit must be 0)
# Report kept in docs/test_results/k6_<ts>_<sha>_create<VUS>.{json,out}
# Optional: LOADGEN_CPUS=10,11 pins k6 to those host CPUs.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${K6_OUT_DIR:-docs/test_results}"; mkdir -p "$OUT"
VUS="${VUS:-32}"; SHA=$(git rev-parse --short HEAD)
TAG="$(date +%Y-%m-%d-%Hh%M)_${SHA}_create${VUS}"
${LOADGEN_CPUS:+taskset -c "$LOADGEN_CPUS"} k6 run -q --summary-export="$OUT/k6_$TAG.json" -e VUS="$VUS" loadtests/create_url_test.js >"$OUT/k6_$TAG.out" 2>&1 || true
python3 - "$OUT/k6_$TAG.json" "$VUS" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))["metrics"]; d = m["http_req_duration"]
fmt = lambda v: f"{v:.1f}ms" if v < 1000 else f"{v/1000:.2f}s"
print(f"vus={sys.argv[2]} reqs={int(m['http_reqs']['count'])} rps={m['http_reqs']['rate']:.1f} p50={fmt(d['med'])} p95={fmt(d['p(95)'])} max={fmt(d['max'])} failed={int(m['http_req_failed']['passes'])}")
PY
