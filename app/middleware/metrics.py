"""Lightweight Prometheus HTTP metrics (pure ASGI).

Replaces prometheus-fastapi-instrumentator, whose per-request route matching and
extra instrumentation cost measurable CPU on the redirect hot path. The route
template is read from ``scope["route"]``, which the router sets for free, so no
route matching happens here. Metric names and labels match the ones documented
in docs/observability.md.
"""

import time

from fastapi import FastAPI, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUESTS = Counter("http_requests_total", "Total HTTP requests", ["method", "handler", "status"])
LATENCY = Histogram(
    "http_request_duration_seconds",
    "HTTP request latency (seconds)",
    ["handler", "method"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
)
IN_PROGRESS = Gauge("http_requests_in_progress", "HTTP requests currently in progress")


class MetricsMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] == "/metrics":
            await self.app(scope, receive, send)
            return

        status = 500
        start = time.perf_counter()

        async def send_wrapper(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        IN_PROGRESS.inc()
        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            IN_PROGRESS.dec()
            route = scope.get("route")
            handler = getattr(route, "path", None) or "unmatched"
            method = scope["method"]
            REQUESTS.labels(method, handler, f"{status // 100}xx").inc()
            LATENCY.labels(handler, method).observe(time.perf_counter() - start)


def expose_metrics(app: FastAPI) -> None:
    @app.get("/metrics", include_in_schema=False)
    async def metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
