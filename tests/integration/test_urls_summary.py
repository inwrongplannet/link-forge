def _make(client, headers, n, prefix="https://example.com/s"):
    return [client.post("/api/v1/urls", json={"original_url": f"{prefix}{i}"}, headers=headers).json() for i in range(n)]


def test_list_reports_total_count_across_pages(client, auth_headers_for_two_users):
    owner, _ = auth_headers_for_two_users
    _make(client, owner, 3)
    res = client.get("/api/v1/urls?page=2&page_size=2", headers=owner)
    assert len(res.json()) == 1
    assert res.headers["x-total-count"] == "3"


def test_total_count_follows_the_search_filter(client, auth_headers_for_two_users):
    owner, _ = auth_headers_for_two_users
    _make(client, owner, 2, "https://example.com/keep")
    _make(client, owner, 1, "https://example.com/other")
    res = client.get("/api/v1/urls?q=keep", headers=owner)
    assert res.headers["x-total-count"] == "2" and len(res.json()) == 2


def test_summary_counts_only_the_users_own_links(client, auth_headers_for_two_users):
    owner, other = auth_headers_for_two_users
    links = _make(client, owner, 3)
    _make(client, other, 1)
    client.patch(f"/api/v1/urls/{links[0]['id']}", json={"is_active": False}, headers=owner)
    assert client.get("/api/v1/urls/summary", headers=owner).json() == {"total_links": 3, "active_links": 2, "total_clicks": 0}
    assert client.get("/api/v1/urls/summary", headers=other).json()["total_links"] == 1


def test_summary_needs_login(client):
    assert client.get("/api/v1/urls/summary").status_code in (401, 403)


def test_edit_destination_and_clear_expiry(client, auth_headers_for_two_users):
    owner, _ = auth_headers_for_two_users
    link = client.post("/api/v1/urls", json={"original_url": "https://example.com/a", "expires_at": "2099-01-01T00:00:00Z"}, headers=owner).json()
    client.get(f"/{link['short_code']}", follow_redirects=False)  # caches the old destination
    res = client.patch(f"/api/v1/urls/{link['id']}", json={"original_url": "https://example.com/b", "expires_at": None}, headers=owner)
    assert res.status_code == 200 and res.json()["expires_at"] is None
    moved = client.get(f"/{link['short_code']}", follow_redirects=False)
    assert moved.status_code == 302 and moved.headers["location"] == "https://example.com/b"
