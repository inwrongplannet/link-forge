import json
import uuid

import pytest
import redis

import app.middleware.rate_limit as rl
from app.database.config import settings


@pytest.fixture
def rds():
    r = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    yield r


def _make_link(client, url="https://example.com/fast?x=1&y=two words"):
    uid = uuid.uuid4().hex[:8]
    client.post("/api/v1/auth/register", json={"username": f"f{uid}", "email": f"f{uid}@t.com", "password": "password123"})
    token = client.post("/api/v1/auth/login", json={"email": f"f{uid}@t.com", "password": "password123"}).json()["access_token"]
    h = {"Authorization": f"Bearer {token}"}
    res = client.post("/api/v1/urls", json={"original_url": url}, headers=h).json()
    return res["short_code"], res["id"], h


def test_cache_hit_served_by_fast_path_matches_route_response(client, rds):
    code, _, _ = _make_link(client)
    first = client.get(f"/{code}", follow_redirects=False)   # miss: FastAPI route, fills cache
    rds.delete(f"clicks:count:{code}", f"clicks:events:{code}")
    second = client.get(f"/{code}", follow_redirects=False, headers={"user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari", "referer": "https://ref.test/"})
    assert first.status_code == second.status_code == 302
    assert first.headers["location"] == second.headers["location"]
    assert rds.get(f"clicks:count:{code}") == "1"
    ev = json.loads(rds.lrange(f"clicks:events:{code}", 0, -1)[0])
    assert ev["device"] == "mobile" and ev["referrer"] == "https://ref.test/"
    rds.delete(f"clicks:count:{code}", f"clicks:events:{code}")


def test_inactive_link_still_410_after_being_cached(client, rds):
    code, url_id, h = _make_link(client)
    client.get(f"/{code}", follow_redirects=False)  # cache it
    assert client.patch(f"/api/v1/urls/{url_id}", json={"is_active": False}, headers=h).status_code == 200
    rds.delete(f"url:{code}")
    client.get(f"/{code}", follow_redirects=False)  # re-cache as inactive (or 410)
    assert client.get(f"/{code}", follow_redirects=False).status_code == 410


def test_unknown_code_404_and_reserved_paths_untouched(client):
    assert client.get("/nope_" + uuid.uuid4().hex[:6], follow_redirects=False).status_code == 404
    assert client.get("/health").status_code == 200
    assert client.get("/metrics").status_code == 200


def test_redirect_rate_limit_applies_once_on_fast_and_slow_path(client, rds, monkeypatch):
    code, _, _ = _make_link(client)
    for k in rds.scan_iter("rl:redirect:*"):
        rds.delete(k)
    rl.enabled = True
    monkeypatch.setattr(settings, "rate_limit_redirect_per_minute", 4)
    statuses = [client.get(f"/{code}", follow_redirects=False).status_code for _ in range(6)]
    # 1st is a cache miss through the route (counted once), the rest take the fast path
    assert statuses == [302, 302, 302, 302, 429, 429]
    res = client.get(f"/{code}", follow_redirects=False)
    assert res.status_code == 429 and int(res.headers["retry-after"]) > 0
    for k in rds.scan_iter("rl:redirect:*"):
        rds.delete(k)


def test_rate_limited_redirects_do_not_buffer_clicks(client, rds, monkeypatch):
    """The limiter runs inside the same Lua call: a rejected request must not count as a click."""
    code, _, _ = _make_link(client)
    for k in rds.scan_iter("rl:redirect:*"):
        rds.delete(k)
    rds.delete(f"clicks:count:{code}", f"clicks:events:{code}")
    rl.enabled = True
    monkeypatch.setattr(settings, "rate_limit_redirect_per_minute", 3)
    statuses = [client.get(f"/{code}", follow_redirects=False).status_code for _ in range(6)]
    assert statuses == [302, 302, 302, 429, 429, 429]
    assert rds.get(f"clicks:count:{code}") == "3"
    assert rds.llen(f"clicks:events:{code}") == 3
    for k in rds.scan_iter("rl:redirect:*"):
        rds.delete(k)
    rds.delete(f"clicks:count:{code}", f"clicks:events:{code}")
