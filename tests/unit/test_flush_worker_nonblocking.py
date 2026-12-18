import asyncio
import time

import pytest

import app.cache.flush_worker as fw


@pytest.mark.asyncio
async def test_flush_runs_off_the_event_loop(monkeypatch):
    """A slow, blocking flush must not stall the loop that serves requests."""
    calls = []

    def slow_flush(r, engine):
        calls.append(1)
        time.sleep(0.4)  # stands in for blocking Redis drain + Postgres batch INSERT
        return 3

    monkeypatch.setattr(fw, "flush_once", slow_flush)
    monkeypatch.setattr(fw.redis.Redis, "from_url", staticmethod(lambda *a, **k: object()))
    monkeypatch.setattr(fw, "create_engine", lambda *a, **k: object())

    stop = asyncio.Event()
    ticks = 0

    async def ticker():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.01)
            ticks += 1

    t = asyncio.create_task(ticker())
    worker = asyncio.create_task(fw.run_flush_worker_async(interval=0.05, stop_event=stop))
    await asyncio.sleep(0.45)  # one flush (0.05 wait + 0.4 blocking) is in flight
    stop.set()
    await asyncio.wait_for(worker, timeout=3)
    t.cancel()

    assert calls, "flush never ran"
    # If flush_once ran on the loop, the ticker would have been frozen for ~0.4s (<=~5 ticks total).
    assert ticks >= 25
