import http from "k6/http";
import { check, fail } from "k6";
import { Counter } from "k6/metrics";

// Open-model test: a fixed arrival rate (requests/second), independent of response time.
// The closed-loop redirect_test.js (500 VUs) measures saturation throughput, where
// latency is inflated by queueing; this one answers "what is p95 AT 1000 RPS?".
//   k6 run -e SHORT_CODE=<code> -e RATE=1000 loadtests/redirect_rate_test.js
const RATE = parseInt(__ENV.RATE || "1000");
const status503 = new Counter("status_503");

export const options = {
    scenarios: {
        steady: {
            executor: "constant-arrival-rate",
            rate: RATE,
            timeUnit: "1s",
            duration: __ENV.DURATION || "1m",
            preAllocatedVUs: 300,
            maxVUs: 2000,
        },
    },
    thresholds: {
        http_req_duration: ["p(95)<100"],
        http_req_failed: ["rate<0.01"],
    },
};

export default function () {
    const shortCode = __ENV.SHORT_CODE;
    if (!shortCode) {
        fail("SHORT_CODE is required");
    }
    const res = http.get(`http://localhost:8080/${shortCode}`, { redirects: 0 });
    if (res.status === 503) status503.add(1);
    check(res, { "status is 302": (r) => r.status === 302 });
}
