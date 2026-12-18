import asyncio

import pytest

from app.middleware.concurrency import ConcurrencyLimiterMiddleware


async def _call(app, path="/x"):
    sent = []

    async def send(msg):
        sent.append(msg)

    async def receive():
        return {"type": "http.request"}

    await app({"type": "http", "method": "GET", "path": path, "headers": []}, receive, send)
    return sent[0]["status"]


@pytest.mark.asyncio
async def test_rejects_with_503_when_saturated_and_recovers():
    gate = asyncio.Event()

    async def slow_app(scope, receive, send):
        await gate.wait()
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    mw = ConcurrencyLimiterMiddleware(slow_app, max_concurrent=1, timeout=0.05)
    first = asyncio.create_task(_call(mw))
    await asyncio.sleep(0.01)
    assert await _call(mw) == 503  # queue wait exceeds timeout
    gate.set()
    assert await first == 200
    assert await _call(mw) == 200  # slot released
