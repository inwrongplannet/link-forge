"""Link creation must stay cheap on the database: it was round-trip bound (~190 req/s).

Regression guards for: one connection checkout per request (auth lookup shares the route's
session) and no refresh() SELECT after the INSERT (created_at comes back via RETURNING).
"""
from sqlalchemy import event

from app.database.session import async_engine


def test_create_url_uses_one_checkout_and_two_statements(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    sync_engine = async_engine.sync_engine
    checkouts, statements = [], []

    def on_checkout(*_):
        checkouts.append(1)

    def on_execute(conn, cursor, statement, *_):
        statements.append(statement.split()[0].upper())

    event.listen(sync_engine, "checkout", on_checkout)
    event.listen(sync_engine, "before_cursor_execute", on_execute)
    try:
        response = client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=headers)
    finally:
        event.remove(sync_engine, "checkout", on_checkout)
        event.remove(sync_engine, "before_cursor_execute", on_execute)

    assert response.status_code == 201
    assert len(checkouts) == 1, f"auth lookup and route should share one session, got {len(checkouts)} checkouts"
    assert statements == ["SELECT", "INSERT"], f"expected user lookup + INSERT..RETURNING only, got {statements}"


def test_create_url_response_has_server_defaults(client, auth_headers_for_two_users):
    headers, _ = auth_headers_for_two_users
    body = client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=headers).json()
    assert body["created_at"] is not None
    assert body["click_count"] == 0
    assert body["is_active"] is True
