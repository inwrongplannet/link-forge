# Deployment

This document covers how to deploy and run Link Forge in various environments.

---

## Local Development

### Prerequisites

- Python 3.12+
- PostgreSQL 15+
- Redis 7+

### Setup

```bash
# Clone and enter the project
git clone https://github.com/inwrongplannet/link-forge.git
cd link-forge

# Create and activate virtual environment
python3 -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Create the database, then configure the app
createdb link_forge
cp .env.example .env  # then edit .env with your credentials
```

### Required Environment Variables

```env
DATABASE_URL=postgresql+psycopg://user:password@localhost:5432/link_forge
REDIS_URL=redis://localhost:6379/0
JWT_SECRET=your-secret-key-here
```

`JWT_SECRET` signs login tokens. If it's missing, the app uses a default that is public in this repository. All settings are listed in [Database → Environment Variables](./database.md#environment-variables).

### Start the Server

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

The database tables are created on first start. The API will be available at `http://localhost:8000`.

### Web App

The web app in `frontend/` is optional for local development and needs Node.js 22+. Build it before you start the server, which then serves it at `http://localhost:8000/app/`:

```bash
cd frontend
npm ci
npm run build
```

While working on the web app, run `npm run dev` instead. It reloads on save and sends API calls to the Docker Compose stack on port 8080 (change that in `vite.config.ts`).

### Run Tests

```bash
PYTHONPATH=. pytest tests/ -s
```

---

## Docker Compose (Recommended)

Docker Compose starts the full stack: application, PostgreSQL, Redis, Prometheus, and Grafana.

### Start

```bash
docker compose up --build -d
```

The app applies any pending migrations when it starts, then serves requests with 6 uvicorn workers (`WEB_WORKERS` changes that). Each worker runs its own asyncio event loop with its own click flush worker task.

Compose reads overrides such as `JWT_SECRET`, `BASE_URL` and the `RATE_LIMIT_*` settings from your shell or a `.env` file.

### Service Ports

| Service | URL | Purpose |
|---|---|---|
| Web app | `http://localhost:8080` | Opens `/app/` |
| API | `http://localhost:8080/api/v1` | Application |
| API Docs | `http://localhost:8080/docs` | Swagger UI |
| PostgreSQL | `localhost:5433` | Database, from this computer only |
| Redis | `localhost:6380` | Cache, from this computer only |
| Prometheus | `http://localhost:9090` | Metrics |
| Grafana | `http://localhost:3001` | Dashboards |

PostgreSQL, Redis, Prometheus and Grafana listen on `127.0.0.1` only, because they use default or no passwords. To reach one from another machine, use an SSH tunnel, for example `ssh -L 3001:localhost:3001 user@server`. The web app on port 8080 is open to the network.

### Run Tests in Docker

```bash
docker compose exec web pytest tests/ -s
```

See [Testing](./testing.md) for what the suites cover.

### Stop and Clean Up

```bash
# Stop containers (keep data)
docker compose down

# Stop and delete all data volumes
docker compose down -v
```

---

## Dockerfile

The production `Dockerfile` first builds the web app with `node:22-alpine`. The final image uses `python:3.12-slim`, has no Node.js, and:

1. Sets `PYTHONDONTWRITEBYTECODE=1` and `PYTHONUNBUFFERED=1`
2. Installs system dependencies: `gcc`, `libpq-dev`, `curl`
3. Installs Python dependencies from `requirements.txt`
4. Copies the project files and the built web app
5. Exposes port 8000
6. Runs `alembic upgrade head`, then `uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 6 --no-access-log`

### Build Standalone

```bash
docker build -t link-forge .
docker run -p 8000:8000 \
  -e DATABASE_URL=postgresql+psycopg://user:pass@host:5432/link_forge \
  -e REDIS_URL=redis://host:6379/0 \
  -e JWT_SECRET=your-secret \
  link-forge
```

### Use the Published Image

Each [release](https://github.com/inwrongplannet/link-forge/releases) is published to GitHub Packages by `.github/workflows/publish-image.yml`. The image holds the API and the web app, so point it at your own PostgreSQL and Redis:

```bash
docker run -p 8000:8000 \
  -e DATABASE_URL="postgresql+psycopg://user:password@your-db-host:5432/link_forge" \
  -e REDIS_URL="redis://your-redis-host:6379/0" \
  -e JWT_SECRET="your-secret" \
  -e BASE_URL="http://localhost:8000" \
  ghcr.io/inwrongplannet/link-forge:1.2.0
```

Keep the same `JWT_SECRET` between restarts, or everyone is signed out. With 6 workers the app can open more than 240 database connections, so raise PostgreSQL's `max_connections` (Compose uses 300) or lower `POOL_SIZE` and `MAX_OVERFLOW`.

---

## CI/CD — GitHub Actions

The CI pipeline is defined in `.github/workflows/ci.yml` and runs on every push/PR to `main`.

### What it does:

1. **Services:** Starts PostgreSQL 15 and Redis 7 as service containers
2. **Python:** Sets up Python 3.12
3. **Dependencies:** Installs from `requirements.txt`
4. **Migrations:** Builds an empty database with `alembic upgrade head`, then checks that it matches the models with `alembic check`
5. **Tests:** Runs `pytest tests/ -s` with CI-specific environment variables

### CI Environment Variables:

```yaml
DATABASE_URL: postgresql+psycopg://link_forge_user:password123@localhost:5432/link_forge
REDIS_URL: redis://localhost:6379/0
JWT_SECRET: ci-super-secret-key
PYTHONPATH: .
```

---

## Database Seeding

The `seed.py` script creates a test user and URL, useful for load testing:

```bash
python seed.py
```

This registers a random user, logs in, creates a URL, and prints the short code. The script targets `http://localhost:8080` (Docker Compose port).

---

## Load Testing

See [Testing → Load Tests](./testing.md#load-tests).

---

## Production Considerations

### Security

- **Set `JWT_SECRET`** to a strong, unique value (use `openssl rand -hex 32`)
- **Change database passwords** from defaults
- **Use HTTPS** in production (set `BASE_URL` accordingly)
- **Remove or restrict** the `/metrics` endpoint behind a firewall

### Scaling

- **Multi-worker:** Uvicorn runs with 6 workers by default. Set `WEB_WORKERS` for Docker Compose, or the `--workers` flag in the `Dockerfile`, to suit your CPU. On the 12-core test machine 6 beat both 4 and 8.
- **Horizontal scaling:** The app is stateless — run multiple instances behind a load balancer
- **Database connection pooling:** Consider PgBouncer for high-concurrency deployments
- **Redis:** Use Redis Cluster or Sentinel for high availability

### Monitoring

- Configure Prometheus alerting rules for error rate and latency spikes
- Set up Grafana alerts for cache hit ratio drops
- Forward JSON logs to a centralized log aggregation system (e.g., ELK, Loki)
