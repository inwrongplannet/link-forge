import json
import uuid

import pytest
import redis
from sqlalchemy import func, select

from app.cache.flush_worker import _flush_events, flush_once
from app.database.config import settings
from app.models.click import Click
from tests.conftest import engine


@pytest.fixture
def rds():
    return redis.Redis.from_url(settings.redis_url, decode_responses=True)


def _create(client, headers):
    res = client.post("/api/v1/urls", json={"original_url": "https://example.com/d"}, headers=headers)
    assert res.status_code == 201
    return res.json()


def _clicks(url_id):
    with engine.connect() as conn:
        return conn.execute(select(func.count()).select_from(Click).where(Click.url_id == uuid.UUID(url_id))).scalar()


def test_link_with_clicks_can_be_deleted(client, rds, auth_headers_for_two_users):
    owner, other = auth_headers_for_two_users
    link = _create(client, owner)
    client.get(f"/{link['short_code']}", follow_redirects=False)
    flush_once(rds, engine)
    assert _clicks(link["id"]) == 1

    assert client.delete(f"/api/v1/urls/{link['id']}", headers=other).status_code == 403
    assert _clicks(link["id"]) == 1

    client.get(f"/{link['short_code']}", follow_redirects=False)  # buffered, never flushed
    assert client.delete(f"/api/v1/urls/{link['id']}", headers=owner).status_code == 204
    assert _clicks(link["id"]) == 0
    assert not rds.exists(f"clicks:count:{link['short_code']}", f"clicks:events:{link['short_code']}")


def test_flush_skips_deleted_link_and_keeps_the_rest(client, auth_headers_for_two_users):
    link = _create(client, auth_headers_for_two_users[0])
    event = {"ip_address": None, "browser": "b", "device": "d", "referrer": None, "clicked_at": "2026-01-01T00:00:00+00:00"}
    _flush_events([{**event, "url_id": str(uuid.uuid4())}, {**event, "url_id": link["id"]}], engine)
    assert _clicks(link["id"]) == 1


def test_alias_longer_than_the_column_is_422(client, auth_headers_for_two_users):
    body = {"original_url": "https://example.com", "custom_alias": "a" * 17}
    res = client.post("/api/v1/urls", json=body, headers=auth_headers_for_two_users[0])
    assert res.status_code == 422, json.dumps(res.json())
