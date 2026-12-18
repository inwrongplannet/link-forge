import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Counter } from "k6/metrics";

// Non-302 responses by cause, so failures are diagnosable from the summary.
const status503 = new Counter("status_503");
const status429 = new Counter("status_429");
const status5xx = new Counter("status_other_5xx");
const status500 = new Counter("status_500");
const status502 = new Counter("status_502");
const status504 = new Counter("status_504");
const status0 = new Counter("status_0_network_error");

export const options = {
    stages: [
        { duration: "30s", target: 500 },
        { duration: "1m", target: 500 },
        { duration: "30s", target: 0 },
    ],
    thresholds: {
        http_req_duration: ["p(95)<100"],
        http_req_failed: ["rate<0.01"],
    },
};

export default function () {
    const shortCode = __ENV.SHORT_CODE;
    if (!shortCode) {
        fail("SHORT_CODE is required; run seed.py and pass its output with -e SHORT_CODE=<code>");
    }

    const res = http.get(`http://localhost:8080/${shortCode}`, { redirects: 0 });
    if (res.status === 503) status503.add(1);
    else if (res.status === 429) status429.add(1);
    else if (res.status === 500) status500.add(1);
    else if (res.status === 502) status502.add(1);
    else if (res.status === 504) status504.add(1);
    else if (res.status >= 500) status5xx.add(1);
    else if (res.status === 0) status0.add(1);
    check(res, { "status is 302": (r) => r.status === 302 });
    sleep(0.1);
}
