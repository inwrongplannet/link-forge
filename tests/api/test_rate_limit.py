import uuid

import pytest
import redis

import app.middleware.rate_limit as rl
from app.database.config import settings


@pytest.fixture
def limiting(monkeypatch):
    """Enable the limiter with tiny limits and a clean key space."""
    r = redis.Redis.from_url(settings.redis_url)
    for k in r.scan_iter("rl:*"):
        r.delete(k)
    rl.enabled = True
    monkeypatch.setattr(settings, "rate_limit_auth_per_minute", 3)
    monkeypatch.setattr(settings, "rate_limit_api_per_minute", 5)
    yield
    for k in r.scan_iter("rl:*"):
        r.delete(k)


def _login(client):
    return client.post("/api/v1/auth/login", json={"email": "nobody@test.com", "password": "x"})


def test_auth_endpoint_limited_per_ip(client, limiting):
    for _ in range(3):
        assert _login(client).status_code != 429
    res = _login(client)
    assert res.status_code == 429
    assert int(res.headers["Retry-After"]) > 0
    assert res.headers["X-RateLimit-Limit"] == "3"
    assert res.headers["X-RateLimit-Remaining"] == "0"


def test_api_limited_per_user_not_shared(client, limiting):
    def make_user():
        uid = uuid.uuid4().hex[:8]
        client.post("/api/v1/auth/register", json={"username": f"u{uid}", "email": f"{uid}@t.com", "password": "password123"})
        tok = client.post("/api/v1/auth/login", json={"email": f"{uid}@t.com", "password": "password123"}).json()["access_token"]
        return {"Authorization": f"Bearer {tok}"}

    rl_auth = settings.rate_limit_auth_per_minute
    settings.rate_limit_auth_per_minute = 0  # registration/login not under test here
    try:
        a, b = make_user(), make_user()
    finally:
        settings.rate_limit_auth_per_minute = rl_auth

    for _ in range(5):
        assert client.get("/api/v1/urls", headers=a).status_code == 200
    assert client.get("/api/v1/urls", headers=a).status_code == 429
    # A different user has their own budget.
    assert client.get("/api/v1/urls", headers=b).status_code == 200


def test_zero_disables_limit(client, limiting, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_auth_per_minute", 0)
    for _ in range(10):
        assert _login(client).status_code != 429


def test_fails_open_when_redis_down(client, limiting, monkeypatch):
    import app.cache.redis_client as redis_module

    async def boom(*a, **k):
        raise ConnectionError("redis down")

    monkeypatch.setattr(redis_module.async_redis_client, "eval", boom)
    for _ in range(5):
        assert _login(client).status_code != 429
