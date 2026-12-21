# Testing

Link Forge has a comprehensive testing strategy covering API tests, integration tests, browser tests, manual shell scripts, and load tests.

---

## Test Structure

```
tests/
├── conftest.py              # Shared fixtures (client, db_session, auth helpers)
├── api/                     # API-level test suites
│   ├── test_analytics_endpoint.py  # Analytics flow & authorization
│   ├── test_rate_limit.py          # Rate limiting verification
│   ├── test_verification.py        # Auth, ownership, pagination tests
│   └── test_verifications.py       # Cache behavior & deactivation tests
├── integration/             # Integration tests
│   ├── test_auth_flow.py           # Register/login/token flow
│   ├── test_redirect_fast_path.py  # Cached redirects and their fallbacks
│   ├── test_delete_url.py          # Deleting links that have clicks
│   ├── test_urls_summary.py        # Total count header, summary, editing a link
│   ├── test_ui_serving.py          # Web app routes & reserved aliases
│   └── test_urls_api.py            # URL CRUD & redirect
├── unit/                    # Unit tests
│   ├── test_concurrency_middleware.py   # Request queue
│   ├── test_config.py                   # Signing key setting
│   ├── test_flush_worker_nonblocking.py # Click flush stays off the event loop
│   ├── test_metrics_middleware.py       # Prometheus metrics
│   └── test_password_offload.py         # Password hashing stays off the event loop
└── scripts/                 # Shell-based smoke tests
    ├── test_docker.sh              # Tests against Docker (port 8080)
    ├── test_endpoints.sh           # Tests against local server (port 8000)
    └── test_final.sh               # Extended endpoint tests
```

---

## Running Tests

### Local

```bash
# From project root with venv activated
PYTHONPATH=. pytest tests/ -s
```

### Docker

```bash
docker compose exec web pytest tests/ -s
```

> The tests write test users and links to the database they run against, so don't point them at one you care about. They use Redis database 15.

### CI (GitHub Actions)

Tests run automatically on every push/PR to `main`. See `.github/workflows/ci.yml`.

---

## Test Fixtures (`conftest.py`)

### `setup_database` (session-scoped, autouse)

Runs `Base.metadata.create_all()` once per test session to ensure tables exist.

### `db_session`

Provides a SQLAlchemy session wrapped in a transaction that is rolled back after the test.

### `reset_async_redis` (autouse)

Creates a new async Redis client before each test, so a client is never reused across event loops.

### `reset_rate_limit` (autouse)

Turns the Redis rate limiter off so unrelated tests never get a `429`, and back on afterwards. `test_rate_limit.py` turns it on for its own tests.

### `client`

Returns a `TestClient` whose requests each get a fresh async database session. Its writes are committed, so tests use unique names.

### `auth_headers_for_two_users`

Registers and logs in two test users with **unique usernames** (generated via `uuid.uuid4().hex[:8]`), returning their auth headers as a tuple. Useful for testing ownership/authorization logic. Unique usernames prevent `409 Conflict` across test runs.

---

## Test Suites

### API Tests

#### `test_analytics_endpoint.py`

End-to-end analytics flow (with flush):
1. Registers two users
2. User 1 creates a URL
3. Simulates 3 clicks with different User-Agent headers (Chrome/desktop, Safari/mobile, Firefox/desktop)
4. Calls `flush_once()` to sync buffered clicks from Redis to Postgres
5. Verifies analytics: `total_clicks == 3`, correct device and browser breakdowns
6. Verifies User 2 cannot access User 1's analytics (returns 404)

#### `test_rate_limit.py`

1. Login is limited per IP, and returns `429` with `Retry-After` and `X-RateLimit-*` headers
2. The API is limited per user, so one user can't use up another's allowance
3. A limit of `0` turns limiting off
4. Requests are let through when Redis is down

#### `test_verification.py`

Comprehensive verification suite:
1. Register/login returns valid JWTs with correct claims
2. Tampered tokens are rejected with 401
3. User B cannot PATCH/DELETE User A's URLs (403)
4. URL listing with PATCH update works correctly
5. Dashboard supports combined search, sort, and pagination

#### `test_verifications.py`

Cache and deactivation behavior:
1. Creates a URL, clears its Redis cache
2. First redirect: cache miss → SQL SELECT (for URL lookup), no DB writes (click goes to Redis)
3. Second redirect: cache hit → no SQL queries at all, click buffered in Redis
4. Verifies Redis click counter increments correctly
5. Deactivates URL via PATCH, invalidates cache → redirect returns 410 immediately

Uses SQLAlchemy `before_cursor_execute` event listener to count SQL queries.

### Integration Tests

#### `test_auth_flow.py`

- Register then login returns tokens
- Login with wrong password returns 401
- User B cannot edit User A's URL (403)

#### `test_create_url_roundtrips.py`

- Creating a link uses one connection checkout (auth and the route share a session) and exactly a `SELECT` plus an `INSERT` (no refresh)
- The response carries the server defaults (`created_at`, `click_count`, `is_active`)

#### `test_auth_user_cache.py`

- The second authenticated request skips the user query
- A cached user stays valid after deletion until the entry is invalidated (the documented trade-off)
- `invalidate_cached_user()` removes the entry; `AUTH_USER_CACHE_TTL=0` turns the cache off
- Redis errors fall back to the database; an unknown user gets `401` and is not cached

#### `test_urls_api.py`

- Create URL returns short code
- Invalid URL returns 422
- Redirect returns 302 with correct `Location` header
- Unknown short code returns 404

### Shell Scripts

Manual smoke test scripts that start a uvicorn server and exercise all endpoints via `curl`:

| Script | Target | Port | Tests |
|---|---|---|---|
| `test_endpoints.sh` | Local server | 8000 | Full CRUD + redirect + analytics |
| `test_docker.sh` | Docker container | 8080 | Same flow against Docker |
| `test_final.sh` | Local server | 8000 | Includes duplicate registration and invalid UUID tests |

---

## Browser Tests

Playwright smoke tests for the web app, in `frontend/e2e/`. They drive a real browser against FastAPI serving the built app at `/app`, with Postgres and Redis behind it.

| Test | Checks |
|---|---|
| Register and sign in | A new account can sign out and sign in again |
| Wrong password | The sign-in page shows a message |
| Alias | A link is created with a chosen alias |
| Reserved alias | `health` is refused with a message |
| Click analytics | Opening the short link redirects and shows up as a click |
| Edit destination | The short link goes to the new address |
| Switch off | The short link answers `410` |
| Bulk delete | The selected links are deleted and the others kept |
| QR dialog | The code is shown and **Download PNG** saves a PNG file |

### Run them

You need Postgres, Redis, the Python packages from `requirements.txt` and Node 22 or later. Use a database you don't care about: the tests leave accounts and links behind.

```bash
cd frontend
npm ci
npx playwright install chromium   # once
npm run build                     # again after every change to the app

DATABASE_URL=postgresql+psycopg://link_forge_user:password123@localhost:5433/link_forge \
REDIS_URL=redis://localhost:6380/0 \
npm run test:e2e
```

Those addresses are the Docker Compose database and Redis (`docker compose up -d db redis`).

Playwright starts its own copy of the app on port 8123, with the three rate limits set to `0`, and stops it afterwards. The app runs the migrations as it starts.

| Variable | Effect |
|---|---|
| `E2E_PYTHON` | Python that runs the app (default `python`), for example `.venv/bin/python` (relative to the project root) |
| `E2E_PORT` | Port for that copy of the app (default `8123`) |
| `E2E_BROWSER_CHANNEL` | `chrome` uses your installed Google Chrome, so you can skip `playwright install` |
| `E2E_BASE_URL` | Test an app that is already running instead. Start it with the rate limits off, and set its `BASE_URL` to the same address, or short links point elsewhere |

After a failure, `npx playwright show-trace test-results/<test>/trace.zip` replays it. The click test waits for the click flush worker, which writes every 10 seconds.

CI runs these in the `e2e` job and uploads the report and traces if it fails.

---

## Load Tests

The scripts are in `loadtests/`, and every recorded run is in [loadtests/RESULTS.md](../loadtests/RESULTS.md).

All test traffic comes from one IP, so start the stack with the rate limits off:

```bash
RATE_LIMIT_AUTH_PER_MINUTE=0 RATE_LIMIT_API_PER_MINUTE=0 RATE_LIMIT_REDIRECT_PER_MINUTE=0 docker compose up --build -d
```

### k6: redirects, flat out (`redirect_test.js`)

500 users open one link as fast as they can: 30 seconds ramping up, 1 minute at full load, 30 seconds ramping down. This shows the most the app can handle, so its latency includes time spent queueing. Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), then:

```bash
SHORT_CODE=$(python seed.py | tail -1)
k6 run -e SHORT_CODE="$SHORT_CODE" loadtests/redirect_test.js
```

### k6: redirects at a fixed rate (`redirect_rate_test.js`)

Sends a set number of requests a second for 1 minute. Use it to see latency at a given load:

```bash
RATE=1000 loadtests/run_k6_rate.sh
```

It prints p50, p90, p95 and max, and saves the report in `docs/test_results/`.

### k6: link creation (`create_url_test.js`)

One signed-in user creates links in a loop. This is the slowest endpoint, because every request writes to the database. It needs `RATE_LIMIT_API_PER_MINUTE=0`:

```bash
VUS=32 loadtests/run_k6_create.sh
```

It prints requests/s, p50, p95 and max, and saves the report in `docs/test_results/` (`k6_<time>_<sha>_create<VUS>.json`).

### Locust: mixed traffic (`locustfile.py`)

Each user logs in and creates a link, then sends 9 redirects for every new link. For a steady-state run, seed accounts first (below). Without seeded accounts, every user also signs up, which is a sign-up stampede.

```bash
pip install locust
locust -f loadtests/locustfile.py --host http://localhost:8080
```

Open `http://localhost:8089` to start the run. To run it without the web page:

```bash
locust -f loadtests/locustfile.py --host http://localhost:8080 --headless --processes 4 -u 500 -r 5 -t 6m
```

Seed accounts right before the run (tokens last 15 minutes):

```bash
python3 loadtests/seed_users.py --count 500   # writes loadtests/.locust_users.json (gitignored)
```

With that file present each simulated user reuses a seeded account. Without it, or with `LOCUST_SIGNUP=1`, every user registers, so add users slowly (`-r 5`): password hashing limits sign-ups to about 18 hashes a second on the reference machine.

### Performance Targets

| Metric | Target |
|---|---|
| Throughput | ≥ 1,000 RPS |
| p95 Latency | < 100ms |
| Error Rate | < 1% |
