import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select

import app.cache.redis_client as redis_module
from app.analytics.parser import extract_browser_and_device
from app.analytics.service import record_click
from app.cache.click_buffer import buffer_click_async, lookup_and_buffer_click_async
from app.cache.metrics import cache_hits, cache_misses, clicks_buffered
from app.database.session import AsyncSessionLocal
from app.middleware.rate_limit import rate_limit
from app.models.url import Url

CACHE_TTL_SECONDS = 300
NEGATIVE_CACHE_TTL_SECONDS = 60
MISS_SENTINEL = "__miss__"

router = APIRouter(tags=["redirect"], dependencies=[Depends(rate_limit("redirect", "rate_limit_redirect_per_minute"))])


@router.get("/{short_code}")
async def redirect_to_original(short_code: str, request: Request):
    cache_key = f"url:{short_code}"
    browser, device = extract_browser_and_device(request.headers.get("user-agent", ""))
    ip_address = request.client.host if request.client else None
    referrer = request.headers.get("referer")

    # One Redis round trip: fetch the cached link and, for a plain active link,
    # buffer the click in the same call.
    cached, buffered, _, _ = await lookup_and_buffer_click_async(
        redis_module.async_redis_client, short_code, MISS_SENTINEL, ip_address, browser, device, referrer
    )

    if cached:
        cache_hits.inc()

        if cached == MISS_SENTINEL:
            raise HTTPException(status_code=404, detail="Short URL not found")

        data = json.loads(cached)

        if data["is_active"] is False:
            raise HTTPException(status_code=410, detail="This link has been deactivated")

        if data.get("expires_at"):
            expires_at = datetime.fromisoformat(data["expires_at"])
            if expires_at < datetime.now(timezone.utc):
                raise HTTPException(status_code=410, detail="This link has expired")

        if not buffered:  # links with an expiry are buffered here, after the expiry check
            buffered = await buffer_click_async(
                redis_module.async_redis_client,
                short_code,
                data["id"],
                ip_address=ip_address,
                browser=browser,
                device=device,
                referrer=referrer,
            )
        if buffered:
            clicks_buffered.inc()

        return RedirectResponse(url=data["original_url"], status_code=302)

    cache_misses.inc()
    # The DB session is opened only here: cache hits (the hot path) never touch Postgres,
    # and a per-request session dependency cost measurable CPU even when unused.
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(Url).where(Url.short_code == short_code))
        url_row = result.scalar_one_or_none()
        if url_row is None:
            await redis_module.async_redis_client.set(cache_key, MISS_SENTINEL, ex=NEGATIVE_CACHE_TTL_SECONDS)
            raise HTTPException(status_code=404, detail="Short URL not found")
        if not url_row.is_active:
            raise HTTPException(status_code=410, detail="This link has been deactivated")
        if url_row.expires_at and url_row.expires_at < datetime.now(timezone.utc):
            raise HTTPException(status_code=410, detail="This link has expired")

        cache_payload = {
            "id": str(url_row.id),
            "original_url": url_row.original_url,
            "is_active": url_row.is_active,
            "expires_at": url_row.expires_at.isoformat() if url_row.expires_at else None,
        }
        await redis_module.async_redis_client.set(cache_key, json.dumps(cache_payload), ex=CACHE_TTL_SECONDS)

        buffered = await buffer_click_async(
            redis_module.async_redis_client,
            short_code,
            str(url_row.id),
            ip_address=ip_address,
            browser=browser,
            device=device,
            referrer=referrer,
        )
        if buffered:
            clicks_buffered.inc()

        if not buffered:
            record_click(db, url_row.id, request)
            await db.commit()

        return RedirectResponse(url=url_row.original_url, status_code=302)
