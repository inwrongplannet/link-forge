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

- **Short links** with your own alias, an expiry date and an on/off switch
- **Click analytics** by day, browser, device and referrer
- **Accounts and rate limits** built in
- **Web app** for all of it, served by the API at `/app`
- **1,646 redirects a second** with 500 users and 0.03% errors ([how it was measured](loadtests/RESULTS.md))

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/inwrongplannet/link-forge.git
cd link-forge
docker compose up --build -d
```

Open <http://localhost:8080> to create an account, shorten links and see their clicks. The API explorer is at <http://localhost:8080/docs>. To run it without Docker, see [Deployment](docs/deployment.md).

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
