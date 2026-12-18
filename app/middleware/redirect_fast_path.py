"""Raw-ASGI fast path for redirect cache hits.

A cache hit on an active, non-expiring link needs no FastAPI routing, dependency
solving, request object or response object: one Redis call (lookup + click
buffering) and a 302. This middleware serves exactly that case. Everything else
(cache miss, 404 sentinel, inactive/expiring links, Redis errors, non-GET, any
other path) falls through to the normal FastAPI route, which stays the single
source of truth for those rules.

Rate limiting is preserved: the redirect limit is applied here and the request is
flagged so the route's dependency does not count it a second time.
"""

import json
import re
from types import SimpleNamespace
from urllib.parse import quote

from starlette.types import ASGIApp, Receive, Scope, Send

import app.cache.redis_client as redis_module
from app.analytics.parser import extract_browser_and_device
from app.api.redirect import MISS_SENTINEL
from app.cache.click_buffer import lookup_and_buffer_click_async
from app.cache.metrics import cache_hits, clicks_buffered
from app.database.config import settings
from app.middleware.rate_limit import consume, identity_for

_CODE = re.compile(r"^/([A-Za-z0-9_-]{1,64})$")
_RESERVED = frozenset({"health", "ready", "metrics", "docs", "redoc", "openapi"})
_ROUTE = SimpleNamespace(path="/{short_code}")  # label used by the metrics middleware


class RedirectFastPath:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] != "GET":
            await self.app(scope, receive, send)
            return
        m = _CODE.match(scope["path"])
        if m is None or m.group(1) in _RESERVED:
            await self.app(scope, receive, send)
            return
        short_code = m.group(1)

        ua = referer = authorization = ""
        for name, value in scope["headers"]:
            if name == b"user-agent":
                ua = value.decode("latin-1")
            elif name == b"referer":
                referer = value.decode("latin-1")
            elif name == b"authorization":
                authorization = value.decode("latin-1")
        client = scope.get("client")
        client_host = client[0] if client else None

        limited = await consume(
            "redirect", identity_for(authorization, client_host), settings.rate_limit_redirect_per_minute
        )
        scope["rate_limit_done"] = True
        rl_headers: dict[str, str] = {}
        if limited is not None:
            allowed, rl_headers, retry_after = limited
            if not allowed:
                body = b'{"detail":"Rate limit exceeded"}'
                headers = [(k.lower().encode(), v.encode()) for k, v in rl_headers.items()]
                headers += [
                    (b"retry-after", str(retry_after).encode()),
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                ]
                scope["route"] = _ROUTE
                await send({"type": "http.response.start", "status": 429, "headers": headers})
                await send({"type": "http.response.body", "body": body})
                return

        browser, device = extract_browser_and_device(ua)
        try:
            cached, buffered = await lookup_and_buffer_click_async(
                redis_module.async_redis_client,
                short_code,
                MISS_SENTINEL,
                client_host,
                browser,
                device,
                referer or None,
            )
        except Exception:
            cached, buffered = None, False  # let the regular route handle (and report) the failure

        if not buffered or not cached:
            await self.app(scope, receive, send)
            return

        cache_hits.inc()
        clicks_buffered.inc()
        location = quote(json.loads(cached)["original_url"], safe=":/%#?=@[]!$&'()*+,;")
        headers = [(b"location", location.encode("latin-1")), (b"content-length", b"0")]
        headers += [(k.lower().encode(), v.encode()) for k, v in rl_headers.items()]
        scope["route"] = _ROUTE
        await send({"type": "http.response.start", "status": 302, "headers": headers})
        await send({"type": "http.response.body", "body": b""})
