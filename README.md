# Link Forge

<p align="center">
  <b>Link Forge</b> is a fast URL shortener API built with FastAPI, Redis and PostgreSQL.<br>
  <a href="https://link-forge-g8fq.netlify.app">How it was built</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/routes.md">API reference</a> ·
  <a href="loadtests/RESULTS.md">Benchmarks</a>
</p>

<p align="center">
  <a href="https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Python 3.12" src="https://img.shields.io/badge/python-3.12-C2571F">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-16181F"></a>
</p>

<p align="center">
  <a href="https://link-forge-g8fq.netlify.app"><img src="docs/screenshots/landing.png" alt="Link Forge landing page: It worked. Then 500 users showed up." width="900"></a>
</p>

I built it in a weekend, put 500 users on it, and watched it break. Then I fixed what gave way, tested again, and kept going until it met every goal I'd set.

## Goals

**All three met**, on redirects, with the rate limiter on:

| | Goal | Now |
|---|---|---|
| Requests per second, 500 users flat out | 1,000 | **1,646** |
| Slowest 5% (p95), at a steady 1,000 a second | under 100 ms | **18 ms** |
| Errors, 500 users flat out | under 1% | **0.03%** |

The first build managed 50 requests a second, and a typical redirect took 9.3 seconds.

**Next, when I come back to it:**

- **2,500 redirects a second**, with p95 still under 100 ms. Today they start to queue at about 1,500.
- **p95 under 100 ms with new links in the mix**, at 500 users. The last run took 1.6 s.

The plan is in [GOALS.md](loadtests/GOALS.md), and every test run is in [RESULTS.md](loadtests/RESULTS.md). All of it was measured on one 12-core machine that also ran the load tests.

## Features

- **Short links** with random codes or your own alias, an optional expiry and an on/off switch
- **Click analytics** by day, browser, device and referrer
- **Web app** served by the API at `/app`: shorten, edit, switch on or off and delete links, one at a time or in bulk
- **QR codes** you can download for any link
- **Analytics page** with a 7, 14, 30 or 90 day chart and breakdowns by browser, device and referring site
- **Accounts** with JWT access and refresh tokens
- **Rate limits** shared by all workers, per account or per IP
- **Monitoring** with Prometheus metrics, JSON logs and health checks

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/inwrongplannet/link-forge.git
cd link-forge
docker compose up --build -d
```

Open <http://localhost:8080> to create an account, shorten links and see their clicks. The API explorer is at <http://localhost:8080/docs>. The app's **See the journey** link opens [the story of how it was built](https://link-forge-g8fq.netlify.app). To run it without Docker, see [Deployment](docs/deployment.md).

## How it works

- **One Redis call per redirect.** For a cached link, one script checks the rate limit, finds the link and counts the click. PostgreSQL isn't touched.
- **Clicks are saved in batches.** Every 10 seconds a background worker moves them from Redis to PostgreSQL.
- **Requests queue instead of failing.** Each of the 6 workers handles 40 at once, and the rest wait up to 5 seconds.
- **Sign-ins can't slow redirects down.** Password hashing has its own threads.

More in [Architecture](docs/architecture.md).

## Documentation

| I want to… | Read |
|---|---|
| Install, configure or deploy it | [Deployment](docs/deployment.md) |
| Call the API | [API routes](docs/routes.md) |
| Understand how it works | [Architecture](docs/architecture.md), [Components](docs/components.md) |
| Work with the database | [Database](docs/database.md), [Migrations](docs/migrations.md) |
| Run the tests or a load test | [Testing](docs/testing.md) |
| Monitor it or fix an error | [Observability](docs/observability.md), [Troubleshooting](docs/troubleshooting.md) |

## License

[MIT](LICENSE) © 2026 Abhishek Muralidharan
