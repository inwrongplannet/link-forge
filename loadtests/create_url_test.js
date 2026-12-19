import http from "k6/http";
import { check, fail } from "k6";

// Closed-loop test of link creation (POST /api/v1/urls) by one signed-in user.
// Creation is the slowest endpoint: it does a database write on every request.
//   k6 run -e VUS=32 loadtests/create_url_test.js
// Needs the API rate limit off (RATE_LIMIT_API_PER_MINUTE=0): all traffic is one user.
const BASE = __ENV.BASE_URL || "http://localhost:8080";
const JSON_HEADERS = { "Content-Type": "application/json" };

export const options = {
    vus: parseInt(__ENV.VUS || "32"),
    duration: __ENV.DURATION || "20s",
    thresholds: { http_req_failed: ["rate<0.01"] },
};

export function setup() {
    const n = Math.random().toString(36).slice(2, 10);
    const body = { username: `k${n}`, email: `k${n}@example.com`, password: "password123" };
    http.post(`${BASE}/api/v1/auth/register`, JSON.stringify(body), { headers: JSON_HEADERS });
    const login = http.post(`${BASE}/api/v1/auth/login`, JSON.stringify({ email: body.email, password: body.password }), { headers: JSON_HEADERS });
    if (login.status !== 200) fail(`login failed: ${login.status}`);
    return login.json("access_token");
}

export default function (token) {
    const res = http.post(
        `${BASE}/api/v1/urls`,
        JSON.stringify({ original_url: "https://example.com/x" }),
        { headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` } },
    );
    check(res, { "201": (r) => r.status === 201 });
}
