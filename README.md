# Link Forge

[![CI](https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/inwrongplannet/link-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/inwrongplannet/link-forge)](https://github.com/inwrongplannet/link-forge/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Link Forge is a URL shortener API built with FastAPI. It features JWT-based authentication, Redis caching, rate limiting, and PostgreSQL for persistent storage.

**[Read how it was built, broken and fixed →](https://link-forge-g8fq.netlify.app)**

## Performance

Measured with k6 on one 12-core machine that also ran the load test, with the rate limiter on.

| Redirects | Goal | Result |
| :--- | :--- | :--- |
| Requests per second (500 users, flat out) | 1,000 | **1,646** |
| Errors (500 users, flat out) | under 1% | **0.03%** |
| p95 latency at a steady 1,000 requests per second | under 100 ms | **18 ms** |

Flat out, p95 is about 165 ms because requests queue. Every run, including the bad ones, is in [loadtests/RESULTS.md](loadtests/RESULTS.md).

## Features

- **URL Shortening:** Generate shortened URLs for any valid original URL.
- **Analytics:** Track click counts, referrers, and device types.
- **Authentication:** Secure endpoints using JWT access and refresh tokens.
- **High Performance:** Uses Redis for Cache-Aside to serve redirects blisteringly fast without hitting the database.
- **Rate Limiting:** Redis-backed fixed-window limits shared across workers: auth endpoints per IP, API per user, redirects per IP. Returns `429` with `Retry-After` and `X-RateLimit-*` headers. Configure with `RATE_LIMIT_AUTH_PER_MINUTE`, `RATE_LIMIT_API_PER_MINUTE`, `RATE_LIMIT_REDIRECT_PER_MINUTE` (`0` disables).
- **Containerized:** Fully reproducible Docker environment for easy deployments.
- **Automated Testing:** Comprehensive unit and integration testing suite utilizing nested transaction rollbacks.

---

## 🚀 Setup Instructions

### 1. Running Locally (Development)

**Prerequisites:**
- Python 3.12+
- PostgreSQL 15+
- Redis 7+

**Steps:**

1. **Clone the repository**
   ```bash
   git clone https://github.com/inwrongplannet/link-forge.git
   cd link-forge
   ```

2. **Set up a virtual environment**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate  # On Windows: .venv\Scripts\activate
   ```

3. **Install dependencies**
   ```bash
   pip install -r requirements.txt
   ```

4. **Configure Environment Variables**
   Ensure your local `.env` file is properly configured with your PostgreSQL and Redis credentials.
   ```env
   DATABASE_URL=postgresql+psycopg://postgres:password123@localhost:5432/link_forge
   REDIS_URL=redis://localhost:6379/0
   JWT_SECRET=your_super_secret_key
   ```

5. **Start the API server**
   ```bash
   # The database schema will be automatically initialized on startup
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```

6. **Run Tests**
   ```bash
   PYTHONPATH=. pytest tests/ -s
   ```

---

### 2. Running with Docker (Recommended)

The easiest way to get the application running is via Docker Compose, which spins up the web server, PostgreSQL, and Redis in isolated containers.

**Prerequisites:**
- Docker & Docker Compose

**Steps:**

1. **Build and start the containers**
   ```bash
   docker compose up --build -d
   ```
   *The API will be available at `http://localhost:8080`.*

2. **Run tests inside Docker**
   ```bash
   docker compose exec web pytest tests/ -s
   ```

3. **Shut down the environment**
   ```bash
   docker compose down -v
   ```

---

### 3. Using the published image

Each release is published to GitHub Packages. The image holds only the API, so point it at your own PostgreSQL and Redis. It runs the database migrations when it starts.

```bash
docker run -p 8000:8000 \
  -e DATABASE_URL="postgresql+psycopg://user:password@your-db-host:5432/link_forge" \
  -e REDIS_URL="redis://your-redis-host:6379/0" \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e BASE_URL="http://localhost:8000" \
  ghcr.io/inwrongplannet/link-forge:1.0.0
```

Keep the same `JWT_SECRET` between restarts, or everyone is signed out. If you leave it unset, the app uses a default key that is public in this repo.

---

## Load Testing

Start the Docker environment with rate limits disabled (all traffic comes from one IP) before running either load test:

```bash
RATE_LIMIT_AUTH_PER_MINUTE=0 RATE_LIMIT_API_PER_MINUTE=0 RATE_LIMIT_REDIRECT_PER_MINUTE=0 docker compose up --build -d
```

### k6 Redirect Test

Install [k6](https://k6.io/docs/get-started/installation/) and create a valid test URL. `seed.py` prints the generated short code:

```bash
pip install -r requirements.txt
SHORT_CODE=$(python seed.py | tail -1)
k6 run -e SHORT_CODE="$SHORT_CODE" loadtests/redirect_test.js
```

The k6 script sends requests to `http://localhost:8080/<short_code>` and requires `SHORT_CODE` to be set.

### k6 Fixed-Rate (open-model) Test

`redirect_test.js` loops 500 VUs as fast as responses allow, so it measures saturation throughput and its latency is queueing delay. To check latency *at* a target load, use the fixed-arrival-rate test:

```bash
RATE=1000 loadtests/run_k6_rate.sh   # prints p50/p90/p95/max at 1000 requests/second for 1 minute
```

Reports are kept under `docs/test_results/`.

### Locust Test

Install Locust and run the test against the Docker API:

```bash
pip install locust
locust -f loadtests/locustfile.py --host http://localhost:8080
```

Then open `http://localhost:8089` to configure and start the Locust run.

To run headless with multiple worker processes instead:

```bash
locust -f loadtests/locustfile.py --host http://localhost:8080 --headless --processes 4 -u 500 -r 5 -t 6m --html docs/test_results/Locust_<timestamp>.html
```

Use a slow spawn rate (about 5 users/s): every user registers and logs in, and bcrypt hashing (~18 hashes/s on the reference setup) is the sign-up bottleneck.

---

## 📡 API Overview

Once the application is running, you can access the interactive API documentation (Swagger UI) at:
- `http://localhost:8000/docs` (Local)
- `http://localhost:8080/docs` (Docker)

### Core Endpoints:
- `POST /api/v1/auth/register` - Register a new user
- `POST /api/v1/auth/login` - Authenticate and receive JWT tokens
- `POST /api/v1/urls` - Create a new shortened URL (Requires Auth)
- `GET /{short_code}` - Redirect to the original URL
- `GET /api/v1/analytics/{url_id}` - View URL statistics (Requires Auth)

### Monitoring & Operations:
- `GET /health` - Liveness probe
- `GET /ready` - Readiness probe (Database & Redis connection check)
- `GET /metrics` - Prometheus metrics (Request rates, latencies, Cache hit ratio)

---

## 🛠 Accessing Integrated Components

When running the application via Docker Compose, all integrated components are exposed to your local machine for easy access and monitoring:

- **FastAPI Application (API & Docs):** [http://localhost:8080](http://localhost:8080) / [http://localhost:8080/docs](http://localhost:8080/docs)
- **PostgreSQL Database:** `localhost:5433` (User: `link_forge_user`, Password: `password123`, DB: `link_forge`)
- **Redis Cache:** `localhost:6380`
- **Prometheus (Metrics Scraper):** [http://localhost:9090](http://localhost:9090)
- **Grafana (Dashboards):** [http://localhost:3001](http://localhost:3001) (Default login: `admin` / `admin`)

*Note: To view metrics in Grafana, add the Prometheus data source at `http://prometheus:9090` (using Docker's internal network) and create your dashboards.*

---

## License

[MIT](LICENSE) © 2026 Abhishek Muralidharan
