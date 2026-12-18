# Link Forge

<p align="center">
  <b>Link Forge</b> is a URL shortener API, load-tested until it broke and fixed until it didn't.<br>
  <a href="https://link-forge-g8fq.netlify.app">How it was built</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/routes.md">API reference</a> ·
  <a href="loadtests/RESULTS.md">Benchmarks</a>
</p>

<p align="center">
  <a href="https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Python 3.12" src="https://img.shields.io/badge/python-3.12-C2571F">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-async-C2571F">
  <img alt="Redis 7" src="https://img.shields.io/badge/Redis-7-C2571F">
  <img alt="PostgreSQL 15" src="https://img.shields.io/badge/PostgreSQL-15-C2571F">
  <img alt="1,646 redirects a second" src="https://img.shields.io/badge/redirects-1%2C646%20a%20second-2E7D4F">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-16181F"></a>
</p>

<p align="center">
  <a href="https://link-forge-g8fq.netlify.app"><img src="docs/screenshots/landing.png" alt="Link Forge landing page: It worked. Then 500 users showed up." width="900"></a>
</p>

**The problem.** It worked with one user. Under load, three things held everyone up:

| | What went wrong | What it cost | The fix |
|---|---|---|---|
| 1 | **Every click waited for one database row.** Each redirect updated the same counter. | 50 requests a second, and 9.3 seconds for a typical redirect | Count clicks in Redis and save them in batches |
| 2 | **One sign-in stalled everyone.** Password hashing blocked the whole worker for over half a second. | 17–21% errors in mixed traffic | Hash on separate threads, and turn extra sign-ins away early |
| 3 | **Saving clicks froze the app.** A background job ran in the same place as the redirects. | Some redirects took over 10 seconds | Run the job in its own thread |

**Where it is now.** All three performance goals are met on redirects, with the rate limiter on:

| Redirects | Goal | Result |
|---|---|---|
| Requests per second, 500 users flat out | 1,000 | **1,646** |
| Errors, 500 users flat out | under 1% | **0.03%** |
| p95 latency at a steady 1,000 requests a second | under 100 ms | **18 ms** |

| The first load test | The first fix |
|---|---|
| <img src="docs/screenshots/break.png" alt="First load test with 500 users: 98.47% of requests failed, with five weak links listed" width="420"> | <img src="docs/screenshots/row-lock.png" alt="Fix 1: a database update on every click replaced by two Redis commands" width="420"> |
| **Fourteen benchmark runs, 50 to 1,646 a second** | **One click, end to end** |
| <img src="docs/screenshots/benchmarks.png" alt="Table of 14 benchmark runs, from 9.31 seconds down to 0.06 seconds per typical redirect" width="420"> | <img src="docs/screenshots/architecture.png" alt="Architecture diagram: visitor, queue, fast path, Redis, flush worker and Postgres" width="420"> |
| **The slowest redirects, explained** | **Every goal, with its limits** |
| <img src="docs/screenshots/flush.png" alt="Fix 12: the slowest 5% at 1,000 requests a second went from 59 to 18 milliseconds" width="420"> | <img src="docs/screenshots/goals.png" alt="Three gauges showing the requests per second, latency and error goals as met" width="420"> |

<sub>Screens are from the <a href="https://link-forge-g8fq.netlify.app">landing page</a>. Measured with k6 on one 12-core machine that also ran the load test. Flat out, requests queue and p95 rises to about 165 ms. Every run is in <a href="loadtests/RESULTS.md">loadtests/RESULTS.md</a>.</sub>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/inwrongplannet/link-forge.git
cd link-forge
docker compose up --build -d
```

The API is now at <http://localhost:8080>, with interactive docs at <http://localhost:8080/docs>.

Create an account, sign in, and shorten a link:

```bash
curl -X POST http://localhost:8080/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username": "demo", "email": "demo@example.com", "password": "change-me-please"}'

TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "demo@example.com", "password": "change-me-please"}' \
  | python3 -c 'import sys, json; print(json.load(sys.stdin)["access_token"])')

curl -X POST http://localhost:8080/api/v1/urls \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"original_url": "https://example.com", "custom_alias": "hello"}'
```

Open <http://localhost:8080/hello> and you'll be redirected.

To run it without Docker, or from the published image, see [Deployment](docs/deployment.md).

## Features

- **Short links.** Random codes or your own alias, with an optional expiry and an on/off switch.
- **Click analytics.** Clicks by day, browser, device and referrer.
- **Accounts.** JWT access and refresh tokens. People can only change their own links.
- **Rate limits.** Shared by all workers: per account for the API, per IP for redirects and sign-ins.
- **Monitoring.** Prometheus metrics, JSON logs and health checks.

## Architecture

```mermaid
flowchart TB
  V([Visitor])
  subgraph APP["app/ (FastAPI, 6 workers)"]
    Q[Request queue<br/>40 per worker]
    F[Fast path<br/>cached links]
    A[FastAPI routes<br/>everything else]
    W[Flush worker<br/>own thread]
  end
  R[(Redis<br/>links, clicks, limits)]
  P[(PostgreSQL<br/>users, links, clicks)]
  V --> Q --> F
  F -- one call --> R
  F -. not cached .-> A
  A --> P
  R -- every 10 s --> W
  W -- one batch --> P
```

- **One Redis call per redirect.** For a cached link, a single script checks the rate limit, finds the link and counts the click. PostgreSQL isn't touched.
- **Queue, don't drop.** Each worker handles 40 requests at once. The rest wait up to 5 seconds before getting a `503`.
- **Clicks are saved in batches.** Every 10 seconds a background worker moves them from Redis to PostgreSQL.
- **Unknown links are remembered.** A `404` is cached for 60 seconds, so made-up codes don't keep hitting the database.
- **Sign-in rushes can't starve redirects.** Password hashing has its own threads and a short queue.

Full details: [docs/architecture.md](docs/architecture.md). Endpoints: [docs/routes.md](docs/routes.md). Every module: [docs/components.md](docs/components.md).

## Documentation

| I want to… | Read |
| :--- | :--- |
| Install, configure or deploy it | [Deployment](docs/deployment.md) |
| Call the API | [API routes](docs/routes.md) |
| Understand how it works | [Architecture](docs/architecture.md) |
| Find my way around the code | [Components](docs/components.md) |
| Look up tables, settings or cache keys | [Database](docs/database.md) |
| Change the database schema | [Migrations](docs/migrations.md) |
| Run the tests or a load test | [Testing](docs/testing.md) |
| Set up metrics, logs and health checks | [Observability](docs/observability.md) |
| Fix an error | [Troubleshooting](docs/troubleshooting.md) |

## Contributing

Issues and pull requests are welcome. Please [run the tests](docs/testing.md#running-tests) before opening one. CI runs them on every pull request.

## License

[MIT](LICENSE) © 2026 Abhishek Muralidharan

---
New to this repo? Start with the [documentation index](docs/README.md), or [read the story](https://link-forge-g8fq.netlify.app) of how it was built, broken and fixed.
