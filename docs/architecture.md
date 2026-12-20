# Architecture

Link Forge is a URL shortener API built with **FastAPI** (Python 3.12). It follows a layered architecture separating concerns into routes, services, data access, caching, and authentication.

## High-Level Overview

```
Client Request
    │
    ▼
┌──────────────────────────────────────────┐
│              FastAPI App                 │
│  (app/main.py — create_app factory)      │
├──────────────────────────────────────────┤
│  Middleware Layer                        │
│  ├─ ConcurrencyLimiterMiddleware (ASGI)  │
│  ├─ MetricsMiddleware (Prometheus, ASGI) │
│  ├─ RedirectFastPath (raw 302, ASGI)     │
│  └─ Global Exception Handlers           │
├──────────────────────────────────────────┤
│  API Routers (app/api/)                  │
│  ├─ auth.py     → /api/v1/auth/*        │
│  ├─ urls.py     → /api/v1/urls/*        │
│  ├─ analytics.py→ /api/v1/urls/*/analytics│
│  ├─ redirect.py → /{short_code}         │
│  └─ health.py   → /health, /ready       │
├──────────────────────────────────────────┤
│  Auth Layer (app/auth/)                  │
│  ├─ dependencies.py (get_current_user)   │
│  ├─ jwt.py (token creation/decode)       │
│  └─ password.py (bcrypt hash/verify)     │
├──────────────────────────────────────────┤
│  Service Layer (app/services/)           │
│  └─ url_service.py (URL creation logic)  │
├──────────────────────────────────────────┤
│  Analytics Layer (app/analytics/)        │
│  ├─ service.py  (record_click fallback)  │
│  └─ parser.py   (user-agent parsing)     │
├──────────────────────────────────────────┤
│  Caching Layer (app/cache/)              │
│  ├─ redis_client.py  (Redis singleton)   │
│  ├─ click_buffer.py  (buffer_click)      │
│  ├─ flush_worker.py  (batch Postgres)    │
│  └─ metrics.py       (Prometheus)        │
├──────────────────────────────────────────┤
│  Data Layer                              │
│  ├─ Models    (app/models/)              │
│  ├─ Schemas   (app/schemas/)             │
│  └─ Database  (app/database/)            │
├──────────────────────────────────────────┤
│  Infrastructure                          │
│  ├─ PostgreSQL (via SQLAlchemy + psycopg)│
│  ├─ Redis      (cache + click buffer)    │
│  ├─ Prometheus (metrics scraping)        │
│  └─ Grafana    (dashboards)              │
└──────────────────────────────────────────┘
```

## Technology Stack

| Layer | Technology | Version |
|---|---|---|
| Web Framework | FastAPI | 0.139.2 |
| ASGI Server | Uvicorn | 0.51.0 |
| ORM | SQLAlchemy | 2.0.51 |
| Database | PostgreSQL | 15 |
| DB Driver | psycopg | 3.3.4 |
| Migrations | Alembic | 1.18.5 |
| Cache | Redis | 7 (alpine) |
| Python Redis | redis-py | 8.0.1 |
| Auth | PyJWT + bcrypt | 2.13.0 / 5.0.0 |
| Validation | Pydantic | 2.13.4 |
| Rate Limiting | Redis fixed-window counters (Lua, custom middleware) | — |
| Metrics | prometheus-client (own ASGI middleware) | — |
| Testing | pytest + httpx | 8.2.2 / 0.27.0 |
| Load Testing | Locust, k6 | — |
| Containerization | Docker + Docker Compose | — |
| CI | GitHub Actions | — |

## Application Factory

The app is created via a factory function `create_app()` in `app/main.py`. This:

1. Creates a `FastAPI` instance with a `lifespan` context manager
2. On startup, calls `initialize_database()` to run the Alembic migrations
3. Starts the click flush worker as an `asyncio.create_task` (not a thread)
4. Adds the pure ASGI middleware stack, outermost first: `ConcurrencyLimiterMiddleware`, `MetricsMiddleware` (Prometheus), `RedirectFastPath`; the FastAPI router sits innermost (see Request Flow)
5. Includes all API routers (`health`, `urls`, `redirect`, `auth`, `analytics`), and `ui` ahead of `redirect` when the web app has been built
6. Registers global exception handlers for `SQLAlchemyError`, `RequestValidationError`, and `Exception`
7. Rate limiting is enforced by the Redis-backed limiter in `app/middleware/rate_limit.py` (no SlowAPI)

Uvicorn runs with 6 workers by default, each worker running its own asyncio event loop with its own flush worker task.

## Request Flow

Requests pass through three pure ASGI middleware before reaching the FastAPI router (no `BaseHTTPMiddleware`):

```
Client Request
    │
    ▼
ConcurrencyLimiterMiddleware   (outermost; limits concurrent requests)
    │
    ▼
MetricsMiddleware              (Prometheus request metrics)
    │
    ▼
RedirectFastPath               (app/middleware/redirect_fast_path.py)
    │  GET /<short_code> only (single path segment; not a reserved name,
    │  see app/core/reserved.py)
    │  1. One Redis call: a Lua script counts the request against the rate
    │     limit, GETs the cached link and, for active links without an
    │     expiry, buffers the click
    │  2. Over the limit: answer 429. Hit: answer with a raw 302, skipping FastAPI routing, dependency
    │     solving and Request/Response objects
    │
    │  Anything else (cache miss, negative-cache sentinel, inactive or
    │  expiring link, Redis error, non-GET) is passed through unchanged
    ▼
FastAPI router → app/api/redirect.py
    - Source of truth for 404/410/expiry rules and DB lookups
    - Opens its DB session only on a cache miss
    - Rate-limit dependency skips requests already flagged by the fast path
      (scope["rate_limit_done"]), so a redirect is never counted twice
```

## Directory Structure

```
link-forge/
├── app/
│   ├── __init__.py
│   ├── main.py              # App factory, lifespan, middleware registration
│   ├── api/                 # Route handlers
│   │   ├── analytics.py     # GET /{url_id}/analytics
│   │   ├── auth.py          # POST /register, /login, /refresh
│   │   ├── health.py        # GET /health, /ready
│   │   ├── redirect.py      # GET /{short_code} → 302 redirect
│   │   ├── ui.py            # Serves the web app at /app
│   │   └── urls.py          # CRUD for shortened URLs
│   ├── analytics/           # Click analytics logic
│   │   ├── parser.py        # User-agent → browser + device
│   │   └── service.py       # record_click()
│   ├── auth/                # Authentication utilities
│   │   ├── dependencies.py  # FastAPI Depends(get_current_user)
│   │   ├── jwt.py           # JWT create/decode
│   │   └── password.py      # bcrypt hash/verify
│   ├── cache/               # Redis caching + click buffering
│   │   ├── click_buffer.py  # buffer_click(), buffer_click_async() — Redis pipeline
│   │   ├── flush_worker.py  # Background batch flush (sync thread + async task)
│   │   ├── metrics.py       # Prometheus cache + click-buffer counters
│   │   └── redis_client.py  # Redis singleton (sync + async_redis_client)
│   ├── core/
│   │   └── reserved.py      # Paths that can't be short codes
│   ├── database/            # Database connection & config
│   │   ├── bootstrap.py     # Runs migrations on startup
│   │   ├── config.py        # Settings (pydantic-settings)
│   │   └── session.py       # Engine + AsyncEngine, SessionLocal + AsyncSessionLocal
│   ├── middleware/          # ASGI middleware & error handling
│   │   ├── concurrency.py   # ConcurrencyLimiterMiddleware (pure ASGI)
│   │   ├── error_handlers.py# Global exception handlers
│   │   ├── metrics.py       # MetricsMiddleware (pure ASGI, Prometheus)
│   │   ├── rate_limit.py    # Redis fixed-window rate limiter
│   │   └── redirect_fast_path.py # Raw 302 fast path for GET /{short_code}
│   ├── models/              # SQLAlchemy ORM models
│   │   ├── click.py         # Click model
│   │   ├── url.py           # Url model
│   │   └── user.py          # User model
│   ├── schemas/             # Pydantic request/response schemas
│   │   ├── analytics.py     # AnalyticsSummary, DailyClicks
│   │   ├── auth.py          # Register, Login, Token schemas
│   │   └── url.py           # UrlCreate, UrlResponse, UrlUpdate
│   ├── services/            # Business logic
│   │   └── url_service.py   # create_short_url()
│   └── utils/               # Shared utilities
│       ├── logging.py       # JSON log formatter
│       └── short_code.py    # Cryptographic short code generator
├── frontend/                # Web app (Vite + React), built into frontend/dist
├── migrations/              # Alembic migrations
│   ├── env.py
│   ├── script.py.mako
│   └── versions/
├── tests/                   # Test suites
│   ├── api/                 # API-level tests
│   ├── integration/         # Integration tests
│   ├── scripts/             # Shell-based test scripts
│   └── unit/                # Unit tests
├── loadtests/               # Performance tests
│   ├── locustfile.py        # Locust load test
│   ├── redirect_test.js     # k6 load test, flat out
│   ├── redirect_rate_test.js # k6 load test, fixed rate
│   └── RESULTS.md           # Every recorded run
├── site/                    # Landing page
├── docs/                    # This documentation
├── .github/workflows/       # CI and image publishing
├── Dockerfile               # Production container image
├── docker-compose.yml       # Full-stack local environment
├── prometheus.yml           # Prometheus scrape config
├── alembic.ini              # Alembic configuration
├── requirements.txt         # Pinned Python dependencies
├── seed.py                  # Data seeder for load tests
└── .env.example             # Template for your local .env
```

## Key Design Decisions

### Cache-Aside Pattern with Redis-Buffered Clicks
Redirects use a **cache-aside** (lazy-loading) strategy with Redis. On a redirect request:
1. Check Redis for `url:{short_code}` → if found, serve from cache (no DB SELECT)
2. On cache miss, query PostgreSQL, populate Redis with a 300-second TTL
3. On URL update/delete, the corresponding cache key is invalidated immediately

Click data is **buffered in Redis** on every redirect (cache hit or miss) by a Lua script that does the `INCR` on the click counter and the `RPUSH` of the event details in the same Redis call that checks the rate limit and reads the cached link (see `app/middleware/redirect_fast_path.py` and `lookup_and_buffer_click_async()`; `buffer_click()` remains for other callers). A background flush worker drains these buffers every 10 seconds and batch-writes to Postgres. This removes all DB writes from the redirect hot path, eliminating row-lock contention.

Unknown short codes are cached with a 60-second negative cache (`__miss__` sentinel) to prevent Postgres stampedes.

### Async Concurrency with Multi-Worker Scaling
All route handlers are `async def` and use `redis.asyncio` for non-blocking Redis I/O. The redirect hot path touches only Redis (no DB interaction on cache hits). A background `asyncio` task runs the click flush worker, which drains buffered clicks to Postgres in a thread, using its own sync SQLAlchemy engine, so requests never wait for it. Uvicorn runs 6 workers for multi-process scaling, with each worker sharing the same PostgreSQL and Redis backends.

SQLAlchemy sessions are provided via `AsyncSession` backed by a greenlet-based async engine (wrapping psycopg3's sync driver). The sync `get_db()` dependency is retained for the flush worker and bootstrap code.

### Short Code Generation
Short codes are generated using `secrets.token_urlsafe()` (cryptographically secure), truncated to 7 characters. On collision, the service retries up to 5 times with fresh codes.

### Structured Logging
All logs are emitted as JSON via a custom `JsonFormatter`, including uvicorn access/error logs. This makes log aggregation and parsing straightforward in production environments.
