# Components

This document details every module and component in the Link Forge application.

---

## Authentication (`app/auth/`)

### `dependencies.py` — FastAPI Auth Dependency

Provides `get_current_user()`, an **async** FastAPI `Depends` callable used to protect routes:

1. Extracts the Bearer token from the `Authorization` header via `HTTPBearer()`
2. Decodes the JWT using `decode_token()`
3. Validates the token type is `"access"` (rejects refresh tokens)
4. Looks the user up by `claims["sub"]` (user UUID). A Redis cache (`auth:user:{id}`, `AUTH_USER_CACHE_TTL`, default 30s) answers first; on a miss, or if Redis errors, it queries Postgres with the request's shared `get_async_db()` session and caches the result. A cache hit returns a detached `User` carrying only `id`, `username` and `email`
5. Raises `401 Unauthorized` if the token is invalid/expired or the user no longer exists

`invalidate_cached_user(user_id)` removes the cache entry. Call it wherever a user is deleted, disabled or renamed; a user deleted directly in the database stays valid for up to the TTL.

### `jwt.py` — JWT Token Management

- **`create_access_token(user_id)`** — Creates a short-lived access token (default: 15 minutes)
- **`create_refresh_token(user_id)`** — Creates a long-lived refresh token (default: 7 days)
- **`decode_token(token)`** — Decodes and validates a JWT, returning the claims dict
- All tokens include `sub` (user ID), `type` (access/refresh), `iat`, and `exp` claims
- Signing algorithm: HS256 (configurable via `settings.jwt_algorithm`)
- Secret key: loaded from `settings.jwt_secret_key`

### `password.py` — Password Hashing

- **`hash_password(plain_password)`** — Hashes with bcrypt (12 rounds)
- **`verify_password(plain_password, password_hash)`** — Verifies a password against its hash
- **`hash_password_async()` / `verify_password_async()`** — Used by the routes. They run the hash on a small thread pool (`BCRYPT_WORKERS`) so it never blocks other requests, and raise `AuthBusyError` (a `503` with `Retry-After`) when `BCRYPT_MAX_PENDING` hashes are already waiting

---

## Services (`app/services/`)

### `url_service.py` — URL Creation Logic

**`create_short_url(db, original_url, user_id, custom_alias, expires_at)`** — sync version for background tasks.

**`create_short_url_async(db, original_url, user_id, custom_alias, expires_at)`** — async version for route handlers. Uses `AsyncSession` with `await db.execute()`.

Both:
1. Validates the URL format (must have `http` or `https` scheme and a netloc)
2. Uses the `custom_alias` if provided, otherwise generates a random 7-char code
3. Attempts to insert the URL row; on `IntegrityError` (duplicate short code):
   - If using a custom alias: raises `ValueError` ("alias already taken")
   - If using a random code: regenerates and retries (up to `MAX_RETRIES = 5`)
4. Returns the created `Url` ORM instance

---

## Analytics (`app/analytics/`)

### `parser.py` — User-Agent Parsing

**`extract_browser_and_device(user_agent_string)`**

Uses the `user-agents` library to parse the `User-Agent` header:
- **Browser:** Extracted as `"{family} {version}"` (e.g., `"Chrome 91.0.4472"`)
- **Device:** Classified as one of: `mobile`, `tablet`, `desktop`, `other`

### `service.py` — Click Recording (fallback)

**`record_click(db, url_id, request)`**

Creates a `Click` row capturing:
- `url_id` — The URL that was clicked
- `ip_address` — From `request.client.host`
- `browser` — Parsed from User-Agent
- `device` — Parsed from User-Agent
- `referrer` — From the `Referer` header

> Note: This function is now only used as a **fallback** when Redis is unavailable. The primary click-recording path uses `buffer_click()` (see Caching below), which buffers click data in Redis for batch flushing to Postgres.

---

## Caching (`app/cache/`)

### `redis_client.py`

Two Redis clients are provided as module-level singletons created from `settings.redis_url` with `decode_responses=True`:
- **`redis_client`** — `redis.Redis` (sync), used by background flush worker and cache invalidation
- **`async_redis_client`** — `redis.asyncio.Redis` (async), used by async route handlers for non-blocking I/O

### `click_buffer.py` — Redis-Buffered Click Recording

The primary click-recording mechanism for the redirect hot path. Instead of writing to Postgres on every redirect, click data is buffered in Redis and flushed to Postgres in batches by a background worker.

**`buffer_click(r, short_code, url_id, ip_address, browser, device, referrer, clicked_at)`**

Buffers a click event in Redis using a pipeline:
- `INCR clicks:count:{short_code}` — atomic click counter
- `RPUSH clicks:events:{short_code}` — JSON-encoded event details (url_id, ip, browser, device, referrer, timestamp)
- Returns `True` on success, `False` if Redis is unavailable (caller falls back to synchronous DB writes)

**`buffer_click_async(short_code, url_id, ip_address, browser, device, referrer, clicked_at)`**

Async wrapper that takes the module-level `async_redis_client` and calls the same pipeline logic with `await`.

**`lookup_and_buffer_click_async(r, short_code, miss_sentinel, ip, browser, device, referrer, rate_key, rate_limit, rate_window)`**

The redirect hot path. One Lua call counts the request against the rate limit (`INCR`/`EXPIRE`/`TTL`), reads the cached link (`GET url:{code}`), and, if the link is cached and the limit is not exceeded, buffers the click (`INCR` plus `RPUSH`). Returns `(cached_value_or_None, click_buffered, rate_count, rate_ttl)`. A request over the limit buffers no click. Used by `RedirectFastPath` and the `/{short_code}` route.

**`drain_click_buffer(r, short_code) -> (delta, events)`**

Atomically reads and clears buffered click data for a short code. Used by the flush worker.

### `flush_worker.py` — Background Click Flush

Periodically drains buffered click data from Redis and writes to Postgres in batches.

**`flush_once(r, engine) -> int`**

Runs a single flush cycle:
1. SCANs Redis for `clicks:count:*` keys
2. Atomically drains each counter + event list
3. Batch UPDATEs `urls.click_count`
4. Batch INSERTs `clicks` rows
5. Returns the number of events flushed

**`run_flush_worker(r, engine, interval, stop_event)`**

Background loop that runs `flush_once()` every `interval` seconds (default: 10s). Runs in a daemon thread started by the FastAPI lifespan. Uses `threading.Event` for graceful shutdown.

**`run_flush_worker_async(r, engine, interval, stop_event)`**

Async variant, launched via `asyncio.create_task` in the app lifespan. Each `flush_once()` runs in a thread (`asyncio.to_thread`), so it never blocks requests on that worker.

### `metrics.py`

Prometheus counters for cache and click-buffer observability:
- **`linkforge_cache_hits_total`** — Redirects served from Redis cache
- **`linkforge_cache_misses_total`** — Redirects that fell through to PostgreSQL
- **`linkforge_clicks_buffered_total`** — Click events buffered in Redis
- **`linkforge_clicks_flushed_total`** — Click events flushed to Postgres
- **`linkforge_flush_cycles_total`** — Flush worker cycles completed
- **`linkforge_flush_errors_total`** — Flush worker cycles that failed
- **`linkforge_redirect_duration_seconds`** — Redirect request latency histogram

---

## Middleware (`app/middleware/`)

All request middleware is pure ASGI (no `BaseHTTPMiddleware`). Order, outermost first: `ConcurrencyLimiterMiddleware`, `MetricsMiddleware`, `RedirectFastPath`, then the FastAPI router.

### `concurrency.py` — ConcurrencyLimiterMiddleware

Outermost pure ASGI middleware. Limits the number of requests handled concurrently.

### `metrics.py` — MetricsMiddleware

Pure ASGI middleware that records Prometheus request metrics with `prometheus-client`. It replaces `prometheus-fastapi-instrumentator`. Not to be confused with `app/cache/metrics.py`, which holds the cache and click-buffer counters.

### `redirect_fast_path.py` — RedirectFastPath

Pure ASGI shortcut for `GET /<short_code>` (a single path segment; names in `RESERVED_PATHS` from `app/core/reserved.py` are excluded). For each such request it:

1. Makes one Redis call, a Lua script that counts the request against the redirect rate limit, GETs the cached link and, for active links without an expiry, buffers the click
2. Answers `429` if the request is over the limit
3. Answers a cache hit with a raw `302`, skipping FastAPI routing, dependency solving and `Request`/`Response` objects

Anything else (cache miss, `__miss__` negative-cache sentinel, inactive or expiring link, Redis error, non-GET) is passed unchanged to the normal route in `app/api/redirect.py`, which remains the source of truth for 404/410/expiry rules and DB lookups. The fast path sets `scope["rate_limit_done"]`, so the route's rate-limit dependency does not count the same request twice. See the Request Flow section in `architecture.md`.

### `error_handlers.py` — Global Exception Handlers

Registered via `register_exception_handlers(app)` in the app factory:

| Exception | Status Code | Error Key | Description |
|---|---|---|---|
| `SQLAlchemyError` | 500 | `database_error` | Catches all database-layer exceptions |
| `Exception` | 500 | `internal_error` | Catch-all for unhandled exceptions (logged with traceback) |
| `RequestValidationError` | 422 | `validation_error` | Pydantic validation failures with per-field details |

All error responses follow a consistent JSON structure:
```json
{
  "error": "error_key",
  "message": "Human-readable message",
  "details": [{ "field": "body.email", "message": "..." }]
}
```

The `details` array is only present for validation errors.

### `rate_limit.py` — Redis Rate Limiter

Fixed-window rate limiter backed by Redis. It replaces the earlier SlowAPI limiter.
- **Storage:** Counters live in Redis and are shared across all Uvicorn workers.
- **Atomicity:** A Lua script increments the window counter in one Redis round trip.
- **Client key:** The user (JWT `sub` claim) when a valid bearer token is present; otherwise the client IP.
- **Scopes:**

| Scope | Setting | Default (per minute) |
|---|---|---|
| `auth` | `RATE_LIMIT_AUTH_PER_MINUTE` | 20 |
| `api` | `RATE_LIMIT_API_PER_MINUTE` | 120 |
| `redirect` | `RATE_LIMIT_REDIRECT_PER_MINUTE` | 6000 |

- A limit of `0` disables that scope.
- **Responses:** Requests over the limit get `429 Too Many Requests` with a `Retry-After` header. `X-RateLimit-*` headers are included.
- **Failure mode:** Fails open. If Redis is unavailable, requests are allowed through.

---

## Utilities (`app/utils/`)

### `short_code.py` — Short Code Generator

```python
def generate_short_code() -> str:
    return secrets.token_urlsafe(SHORT_CODE_LENGTH)[:SHORT_CODE_LENGTH]
```

- Uses `secrets.token_urlsafe()` for cryptographic randomness
- Length: 7 characters (URL-safe base64 alphabet: `A-Za-z0-9_-`)
- Collision probability is extremely low but handled by retry logic in `url_service.py`

### `logging.py` — Structured JSON Logging

**`JsonFormatter`** — Custom `logging.Formatter` that outputs JSON:
```json
{
  "level": "INFO",
  "message": "Application started",
  "logger": "linkforge",
  "time": "2026-07-27T10:30:00"
}
```

If an exception is present, an `"exception"` key is added with the formatted traceback.

**`configure_logging()`** — Sets up the JSON formatter on:
- The root logger
- Uvicorn loggers (`uvicorn`, `uvicorn.access`, `uvicorn.error`)

Called at module level in `app/main.py` before the app is created.

---

## Schemas (`app/schemas/`)

Pydantic models for request validation and response serialization.

### `auth.py`
| Schema | Fields | Validators |
|---|---|---|
| `RegisterRequest` | `username`, `email` (EmailStr), `password` | Password ≥ 8 chars |
| `LoginRequest` | `email` (EmailStr), `password` | — |
| `TokenResponse` | `access_token`, `refresh_token`, `token_type` | Default: `"bearer"` |
| `RefreshRequest` | `refresh_token` | — |

### `url.py`
| Schema | Fields | Validators |
|---|---|---|
| `UrlCreateRequest` | `original_url` (HttpUrl), `custom_alias` (optional), `expires_at` (optional) | Alias must be alphanumeric, up to 16 characters and not in `RESERVED_PATHS` |
| `UrlResponse` | `id`, `short_code`, `short_url`, `original_url`, `is_active`, `click_count`, `expires_at`, `created_at` | `from_attributes = True` |
| `UrlUpdateRequest` | `original_url` (optional), `is_active` (optional), `expires_at` (optional) | — |

### `analytics.py`
| Schema | Fields |
|---|---|
| `DailyClicks` | `date` (str), `clicks` (int) |
| `AnalyticsSummary` | `total_clicks`, `daily_clicks` (list), `top_browsers` (dict), `top_devices` (dict), `top_referrers` (dict) |
