from fastapi.testclient import TestClient

from app.main import app


def test_metrics_endpoint_reports_route_template_not_raw_path():
    c = TestClient(app)
    c.get("/health")
    c.get("/does-not-exist-code", follow_redirects=False)
    body = c.get("/metrics").text
    assert 'http_requests_total{handler="/health",method="GET",status="2xx"}' in body
    assert 'handler="/{short_code}"' in body  # templated, so label cardinality stays bounded
    assert "http_request_duration_seconds_bucket" in body
