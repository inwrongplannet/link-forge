"""Authenticated requests cache the user lookup in Redis for settings.auth_user_cache_ttl seconds."""
import asyncio
import uuid

import redis as sync_redis
import redis.asyncio as aioredis
from redis.exceptions import RedisError
from sqlalchemy import delete, event

import app.cache.redis_client as redis_module
from app.auth.dependencies import invalidate_cached_user, user_cache_key
from app.auth.jwt import decode_token
from app.database.config import settings
from app.database.session import SessionLocal, async_engine
from app.models.user import User


def _statements_during(fn):
    statements = []

    def on_execute(conn, cursor, statement, *_):
        statements.append(statement.split()[0].upper())

    event.listen(async_engine.sync_engine, "before_cursor_execute", on_execute)
    try:
        result = fn()
    finally:
        event.remove(async_engine.sync_engine, "before_cursor_execute", on_execute)
    return result, statements


def _create(client, headers):
    return client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=headers)


def _user_id(headers):
    return decode_token(headers["Authorization"].split()[1])["sub"]


def _delete_user_row(user_id):
    with SessionLocal() as db:
        db.execute(delete(User).where(User.id == uuid.UUID(user_id)))
        db.commit()


def _sync_redis():
    return sync_redis.Redis.from_url(settings.redis_url, decode_responses=True)


def test_second_request_skips_the_user_query(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    first, first_sql = _statements_during(lambda: _create(client, headers))
    second, second_sql = _statements_during(lambda: _create(client, headers))
    assert first.status_code == second.status_code == 201
    assert first_sql == ["SELECT", "INSERT"]
    assert second_sql == ["INSERT"], f"cache hit should leave only the INSERT, got {second_sql}"


def test_cached_user_stays_valid_after_deletion_until_invalidated(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    assert client.get("/api/v1/urls", headers=headers).status_code == 200  # populates the cache
    uid = _user_id(headers)
    assert _sync_redis().get(user_cache_key(uid)) is not None

    _delete_user_row(uid)
    # Documented trade-off: valid for up to auth_user_cache_ttl seconds after deletion.
    assert client.get("/api/v1/urls", headers=headers).status_code == 200

    sync_redis.Redis.from_url(settings.redis_url).delete(user_cache_key(uid))  # what invalidate_cached_user does
    assert client.get("/api/v1/urls", headers=headers).status_code == 401


def test_invalidate_cached_user_removes_the_entry(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    client.get("/api/v1/urls", headers=headers)
    uid = _user_id(headers)
    assert _sync_redis().get(user_cache_key(uid)) is not None
    async def go():  # the shared async client is bound to the TestClient's loop; use a fresh one here
        redis_module.async_redis_client = aioredis.from_url(settings.redis_url, decode_responses=True)
        await invalidate_cached_user(uid)
    asyncio.run(go())
    assert _sync_redis().get(user_cache_key(uid)) is None


def test_ttl_zero_disables_cache(client, auth_headers_for_two_users, monkeypatch):
    monkeypatch.setattr(settings, "auth_user_cache_ttl", 0)
    headers, _ = auth_headers_for_two_users
    _create(client, headers)
    _, sql = _statements_during(lambda: _create(client, headers))
    assert sql == ["SELECT", "INSERT"]


def test_redis_down_falls_back_to_database(client, auth_headers_for_two_users, monkeypatch):
    headers, _ = auth_headers_for_two_users

    async def boom(*a, **k):
        raise RedisError("down")

    monkeypatch.setattr(redis_module.async_redis_client, "get", boom)
    monkeypatch.setattr(redis_module.async_redis_client, "set", boom)
    response = client.get("/api/v1/urls", headers=headers)
    assert response.status_code == 200


def test_unknown_user_is_rejected_and_not_cached(client):
    from app.auth.jwt import create_access_token
    uid = str(uuid.uuid4())
    headers = {"Authorization": f"Bearer {create_access_token(uid)}"}
    assert client.get("/api/v1/urls", headers=headers).status_code == 401
    assert _sync_redis().get(user_cache_key(uid)) is None
