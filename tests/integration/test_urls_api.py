def test_create_url_returns_short_code(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    response = client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=headers)
    assert response.status_code == 201
    body = response.json()
    assert "short_code" in body
    assert body["original_url"] == "https://example.com/"

def test_create_url_rejects_invalid_url(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    response = client.post("/api/v1/urls", json={"original_url": "not-a-url"}, headers=headers)
    assert response.status_code == 422

def test_redirect_follows_to_original_url(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    create = client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=headers)
    short_code = create.json()["short_code"]
    response = client.get(f"/{short_code}", follow_redirects=False)
    # Using TestClient from httpx, a redirect is 307 or 302
    assert response.status_code in (302, 307)
    assert response.headers["location"] == "https://example.com/"

def test_redirect_returns_404_for_unknown_code(client):
    response = client.get("/doesnotexist")
    assert response.status_code == 404


def test_redirect_cache_hit_buffers_click_in_one_call(client):
    """A cache hit on an active link buffers exactly one click event."""
    import json

    import redis

    from app.database.config import settings

    uid = __import__("uuid").uuid4().hex[:8]
    client.post("/api/v1/auth/register", json={"username": f"b{uid}", "email": f"b{uid}@t.com", "password": "password123"})
    token = client.post("/api/v1/auth/login", json={"email": f"b{uid}@t.com", "password": "password123"}).json()["access_token"]
    code = client.post(
        "/api/v1/urls", json={"original_url": "https://example.com/buf"}, headers={"Authorization": f"Bearer {token}"}
    ).json()["short_code"]

    r = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    r.delete(f"clicks:count:{code}", f"clicks:events:{code}")

    first = client.get(f"/{code}", follow_redirects=False, headers={"user-agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0"})
    second = client.get(f"/{code}", follow_redirects=False)  # now a cache hit
    assert first.status_code == second.status_code == 302

    assert r.get(f"clicks:count:{code}") == "2"
    events = [json.loads(e) for e in r.lrange(f"clicks:events:{code}", 0, -1)]
    assert len(events) == 2 and all(e["url_id"] for e in events)
    assert {"ip_address", "browser", "device", "referrer", "clicked_at"} <= events[1].keys()
    r.delete(f"clicks:count:{code}", f"clicks:events:{code}")


def test_redis_failure_on_redirect_returns_503_not_500(client, monkeypatch):
    import redis

    import app.api.redirect as redirect_module

    async def boom(*a, **k):
        raise redis.exceptions.TimeoutError("Timeout reading from redis")

    monkeypatch.setattr(redirect_module, "lookup_and_buffer_click_async", boom)
    res = client.get("/anycode", follow_redirects=False)
    assert res.status_code == 503
    assert res.headers["Retry-After"] == "1"
    assert res.json()["error"] == "cache_unavailable"
