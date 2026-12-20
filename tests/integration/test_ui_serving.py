import uuid

import pytest
from fastapi.testclient import TestClient

from app.api import ui
from app.main import create_app


@pytest.fixture
def ui_client(tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>link forge ui</html>")
    (tmp_path / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(ui, "DIST_DIR", tmp_path)
    with TestClient(create_app()) as c:
        yield c


def test_app_redirects_to_trailing_slash_not_short_code(ui_client):
    res = ui_client.get("/app", follow_redirects=False)
    assert res.status_code == 307 and res.headers["location"] == "/app/"


def test_root_redirects_to_ui(ui_client):
    res = ui_client.get("/", follow_redirects=False)
    assert res.headers["location"] == "/app/"


def test_ui_serves_index_and_client_routes(ui_client):
    assert "link forge ui" in ui_client.get("/app/").text
    deep = ui_client.get("/app/links/abc123")
    assert deep.status_code == 200 and "link forge ui" in deep.text


def test_assets_are_cached_and_missing_assets_404(ui_client):
    res = ui_client.get("/app/assets/app.js")
    assert res.status_code == 200 and "immutable" in res.headers["cache-control"]
    assert ui_client.get("/app/assets/nope.js").status_code == 404


def test_path_traversal_does_not_leak_files(ui_client, tmp_path):
    (tmp_path.parent / "secret.txt").write_text("secret")
    res = ui_client.get("/app/..%2fsecret.txt")
    assert "secret" not in res.text


def test_null_byte_in_path_is_404_not_500(ui_client):
    assert ui_client.get("/app/a%00.js").status_code == 404


def test_ui_sends_security_headers(ui_client):
    res = ui_client.get("/app/")
    assert "default-src 'self'" in res.headers["content-security-policy"]
    assert res.headers["x-frame-options"] == "DENY"


def test_short_links_still_redirect_alongside_ui(ui_client):
    uid = uuid.uuid4().hex[:8]
    ui_client.post("/api/v1/auth/register", json={"username": f"u{uid}", "email": f"u{uid}@t.com", "password": "password123"})
    token = ui_client.post("/api/v1/auth/login", json={"email": f"u{uid}@t.com", "password": "password123"}).json()["access_token"]
    created = ui_client.post("/api/v1/urls", json={"original_url": "https://example.com/x"}, headers={"Authorization": f"Bearer {token}"}).json()
    res = ui_client.get(f"/{created['short_code']}", follow_redirects=False)
    assert res.status_code == 302 and res.headers["location"] == "https://example.com/x"


@pytest.mark.parametrize("alias", ["app", "APP", "api", "docs", "health"])
def test_reserved_aliases_are_rejected(client, alias):
    uid = uuid.uuid4().hex[:8]
    client.post("/api/v1/auth/register", json={"username": f"r{uid}", "email": f"r{uid}@t.com", "password": "password123"})
    token = client.post("/api/v1/auth/login", json={"email": f"r{uid}@t.com", "password": "password123"}).json()["access_token"]
    res = client.post("/api/v1/urls", json={"original_url": "https://example.com", "custom_alias": alias}, headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 422
