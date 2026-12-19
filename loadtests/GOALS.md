# Performance Goals

The first goal (redirects: 1000 RPS, p95 < 100ms, < 1% errors) was met on 2026-12-19; see [RESULTS.md](./RESULTS.md). These are the next two. Each checkpoint follows the usual routine: one change, measured, logged in `RESULTS.md` with its reports kept in `docs/test_results/`, then PR, CI, merge.

## Goal A: mixed traffic

**500 users on the seeded Locust mix (90% redirects, 10% creates): p95 < 100ms, < 1% errors.**
Measured with `python3 loadtests/seed_users.py --count 500` then the headless Locust command in [docs/testing.md](../docs/testing.md). Must hold in 3 of 3 runs.
Starting point: Run 83, p95 1.6s, 0 errors, 603 RPS (before the link-creation fixes, which took creates from ~190 to ~190-330 req/s).

## Goal B: redirect scale

**2,500 redirects/s at p95 < 100ms and < 1% errors**, measured with the fixed-rate k6 test (`RATE=2500 loadtests/run_k6_rate.sh`). Must hold in 3 of 3 runs.
Starting point: ~1,500 RPS before queueing; p95 13-27ms at 1,000 RPS (runs O13-O20).

## Checkpoints

| # | Checkpoint | Done when | Status |
| :--- | :--- | :--- | :--- |
| 1 | **Measurement integrity.** Pin the app and the load generators to separate CPU cores (`docker-compose.pinned.yml`, `LOADGEN_CPUS`), then re-baseline both goals. | Run-to-run noise at a fixed rate is measured, and baselines for A and B are logged | In progress: pinning files added. First pinned runs were *worse* than unpinned (see RESULTS.md, 2026-12-19 pinned baselines); the layout needs tuning before baselines are trusted |
| 2 | **Goal A, creates.** Raw-SQL insert path (skip the ORM) and fewer FastAPI dependencies on the create route. | Creates reach 600+ req/s; mix re-run and logged | Not started |
| 3 | **Goal A, close-out.** Fix whatever the mix profile shows next (bcrypt contention, flush worker under write load). | Goal A met in 3 of 3 runs | Not started |
| 4 | **Goal B, profile.** Find what limits 2,000-2,500 RPS: Redis, worker CPU or the Lua script. | The limit is named, with evidence, in `RESULTS.md` | Not started |
| 5 | **Goal B, scale.** Fix the dominant limit, one change per checkpoint. | Goal B met in 3 of 3 runs | Not started |

## Known risks

- **Goal B may exceed this machine.** The app, Postgres, Redis and the load generator share one 12-CPU Docker VM. If checkpoint 4 shows a hardware limit, stop and write down what the next step needs (a second host, more cores) instead of tuning around it.
- **Docker Desktop caveat.** Compose `cpuset` pins containers inside the Docker VM. `taskset` pins k6 on the host. The two do not map onto the same cores, so pinning separates the services from each other but cannot fully isolate them from the load generator. A separate load-generator machine would.
- **Noise.** Single 20s-1min runs vary by about ±10% (±20% at saturation). Decide with interleaved A/B runs or 3 of 3 repeats, not one number.

## Data note

On 2026-12-19 the `clicks` table (9.8M rows of synthetic load-test data from 2026-08-30 onward) was truncated with the user's earlier approval. The user cancelled the request, but the message arrived after the truncation had run, and the table cannot be restored (no backup). Baselines from checkpoint 1 onward therefore start from a near-empty `clicks` table and are not directly comparable with runs 20-83 and O1-O20, which ran against a table of up to 9M rows.
