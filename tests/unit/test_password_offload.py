import asyncio
import time

import pytest

from app.auth.password import hash_password_async, verify_password_async


@pytest.mark.asyncio
async def test_hashing_does_not_block_the_event_loop():
    ticks = 0

    async def ticker():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.01)
            ticks += 1

    task = asyncio.create_task(ticker())
    start = time.perf_counter()
    hashed = await hash_password_async("password123")
    elapsed = time.perf_counter() - start
    task.cancel()
    # A bcrypt(12) hash takes ~100ms+; a blocked loop would have produced ~0 ticks.
    assert ticks >= elapsed / 0.01 * 0.5
    assert await verify_password_async("password123", hashed) is True
    assert await verify_password_async("wrong", hashed) is False


@pytest.mark.asyncio
async def test_sheds_load_when_hash_queue_is_full(monkeypatch):
    from app.auth import password
    from app.database.config import settings

    monkeypatch.setattr(settings, "bcrypt_max_pending", 2)
    results = await asyncio.gather(*[password.hash_password_async("x") for _ in range(5)], return_exceptions=True)
    busy = [r for r in results if isinstance(r, password.AuthBusyError)]
    ok = [r for r in results if isinstance(r, str)]
    assert len(ok) == 2 and len(busy) == 3
    assert password._pending == 0  # counter is released even for rejected/finished calls


def test_auth_busy_maps_to_503_with_retry_after(client, monkeypatch):
    from app.auth import password

    async def busy(*a, **k):
        raise password.AuthBusyError

    monkeypatch.setattr("app.api.auth.verify_password_async", busy)
    client.post("/api/v1/auth/register", json={"username": "busyu", "email": "busyu@t.com", "password": "password123"})
    res = client.post("/api/v1/auth/login", json={"email": "busyu@t.com", "password": "password123"})
    assert res.status_code == 503 and res.headers["Retry-After"] == "1"
    assert res.json()["error"] == "auth_busy"
