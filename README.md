# Link Forge

A fast URL shortener API built with FastAPI, Redis and PostgreSQL.

[![CI](https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/inwrongplannet/link-forge)](https://github.com/inwrongplannet/link-forge/releases)
[![Python 3.12](https://img.shields.io/badge/python-3.12-blue.svg)](requirements.txt)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Documentation](docs/README.md) · [API reference](docs/routes.md) · [Benchmarks](loadtests/RESULTS.md) · [How it was built](https://link-forge-g8fq.netlify.app)

## Features

- **Short links** with random codes or your own alias, optional expiry, and an on/off switch
- **Click analytics** by day, browser, device and referrer
- **Fast redirects**: a cached link takes one Redis call and never touches PostgreSQL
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

## How it works

```mermaid
flowchart LR
    V([Visitor]) -->|GET /code| Q[Request queue]
    Q --> F[Fast path]
    F <-->|limit, look up, count| R[(Redis)]
    F -->|302| V
    F -.->|not cached| A[FastAPI route]
    A -.-> P[(PostgreSQL)]
    R -->|every 10 s| W[Flush worker]
    W -->|one batch| P
```

Clicks are counted in Redis and saved to PostgreSQL in batches, so nobody waits for a database write. [Architecture](docs/architecture.md) covers the details.

## Performance

| Redirects | Goal | Result |
| :--- | :--- | :--- |
| Requests per second, 500 users flat out | 1,000 | **1,646** |
| Errors, 500 users flat out | under 1% | **0.03%** |
| p95 latency at a steady 1,000 requests per second | under 100 ms | **18 ms** |

Measured with k6 on one 12-core machine that also ran the load test, with the rate limiter on. Flat out, requests queue and p95 rises to about 165 ms. Every run is in [loadtests/RESULTS.md](loadtests/RESULTS.md).

## Contributing

Issues and pull requests are welcome. Please [run the tests](docs/testing.md#running-tests) before opening one. CI runs them on every pull request.

## License

[MIT](LICENSE) © 2026 Abhishek Muralidharan
