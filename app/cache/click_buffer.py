"""Redis-backed click buffering for the redirect hot path.

Instead of writing to Postgres on every redirect, we buffer click data in Redis
and flush to Postgres in batches via a background worker. This removes all DB
writes from the redirect hot path, eliminating the single-row lock contention
that capped throughput at ~50 RPS.
"""

import json
import logging
from datetime import datetime, timezone

import redis
import redis.asyncio as aioredis

logger = logging.getLogger("linkforge.click_buffer")


def buffer_click(
    r: redis.Redis,
    short_code: str,
    url_id: str,
    ip_address: str | None,
    browser: str,
    device: str,
    referrer: str | None,
    clicked_at: datetime | None = None,
) -> bool:
    """Buffer a click event in Redis for later batch flushing to Postgres.

    Returns True on success, False if Redis is unavailable (caller may fall
    back to synchronous DB writes).
    """
    if clicked_at is None:
        clicked_at = datetime.now(timezone.utc)

    event = {
        "url_id": url_id,
        "ip_address": ip_address,
        "browser": browser,
        "device": device,
        "referrer": referrer,
        "clicked_at": clicked_at.isoformat(),
    }

    try:
        pipe = r.pipeline()
        pipe.incr(f"clicks:count:{short_code}")
        pipe.rpush(f"clicks:events:{short_code}", json.dumps(event))
        pipe.execute()
        return True
    except redis.RedisError:
        logger.exception("Failed to buffer click for %s", short_code)
        return False


async def buffer_click_async(
    r: aioredis.Redis,
    short_code: str,
    url_id: str,
    ip_address: str | None,
    browser: str,
    device: str,
    referrer: str | None,
    clicked_at: datetime | None = None,
) -> bool:
    if clicked_at is None:
        clicked_at = datetime.now(timezone.utc)

    event = {
        "url_id": url_id,
        "ip_address": ip_address,
        "browser": browser,
        "device": device,
        "referrer": referrer,
        "clicked_at": clicked_at.isoformat(),
    }

    try:
        pipe = r.pipeline()
        pipe.incr(f"clicks:count:{short_code}")
        pipe.rpush(f"clicks:events:{short_code}", json.dumps(event))
        await pipe.execute()
        return True
    except aioredis.RedisError:
        logger.exception("Failed to buffer click for %s", short_code)
        return False


def drain_click_buffer(
    r: redis.Redis, short_code: str
) -> tuple[int, list[dict]]:
    """Atomically read and clear buffered click data for a short code.

    Returns (click_count_increment, list_of_click_events).
    """
    count_key = f"clicks:count:{short_code}"
    events_key = f"clicks:events:{short_code}"

    try:
        pipe = r.pipeline()
        pipe.get(count_key)
        pipe.delete(count_key)
        pipe.lrange(events_key, 0, -1)
        pipe.delete(events_key)
        results = pipe.execute()

        raw_count = results[0]
        delta = int(raw_count) if raw_count else 0

        raw_events = results[2]
        events = [json.loads(e) for e in raw_events] if raw_events else []

        return delta, events
    except redis.RedisError:
        logger.exception("Failed to drain click buffer for %s", short_code)
        return 0, []


async def drain_click_buffer_async(
    r: aioredis.Redis, short_code: str
) -> tuple[int, list[dict]]:
    count_key = f"clicks:count:{short_code}"
    events_key = f"clicks:events:{short_code}"

    try:
        pipe = r.pipeline()
        pipe.get(count_key)
        pipe.delete(count_key)
        pipe.lrange(events_key, 0, -1)
        pipe.delete(events_key)
        results = await pipe.execute()

        raw_count = results[0]
        delta = int(raw_count) if raw_count else 0

        raw_events = results[2]
        events = [json.loads(e) for e in raw_events] if raw_events else []

        return delta, events
    except aioredis.RedisError:
        logger.exception("Failed to drain click buffer for %s", short_code)
        return 0, []


# --- Single-round-trip redirect lookup + click buffering -----------------------
#
# On a cache hit the redirect used to cost two Redis round trips: GET the cached
# URL, then a MULTI/EXEC pipeline (INCR + RPUSH) to buffer the click. This Lua
# script does both atomically in one call. It only buffers when the cached link
# is active and has no expiry; anything else is returned untouched so the Python
# caller applies the 404/410/expiry rules and buffers the click itself.

_HIT_AND_BUFFER_LUA = """
local count, ttl = 0, 0
local limit = tonumber(ARGV[7])
if limit > 0 then
  count = redis.call('INCR', KEYS[4])
  if count == 1 then redis.call('EXPIRE', KEYS[4], ARGV[8]) end
  ttl = redis.call('TTL', KEYS[4])
  if count > limit then return {false, 0, count, ttl} end
end
local cached = redis.call('GET', KEYS[1])
if not cached then return {false, 0, count, ttl} end
if cached == ARGV[6] then return {cached, 0, count, ttl} end
local data = cjson.decode(cached)
if data['is_active'] == false or (data['expires_at'] ~= nil and data['expires_at'] ~= cjson.null) then
  return {cached, 0, count, ttl}
end
local function nn(v) if v == '' then return cjson.null end return v end
redis.call('INCR', KEYS[2])
redis.call('RPUSH', KEYS[3], cjson.encode({
  url_id = data['id'], ip_address = nn(ARGV[1]), browser = ARGV[2],
  device = ARGV[3], referrer = nn(ARGV[4]), clicked_at = ARGV[5],
}))
return {cached, 1, count, ttl}
"""

_script_cache: tuple | None = None


def _hit_script(r: aioredis.Redis):
    global _script_cache
    if _script_cache is None or _script_cache[0] is not r:
        _script_cache = (r, r.register_script(_HIT_AND_BUFFER_LUA))
    return _script_cache[1]


async def lookup_and_buffer_click_async(
    r: aioredis.Redis,
    short_code: str,
    miss_sentinel: str,
    ip_address: str | None,
    browser: str,
    device: str,
    referrer: str | None,
    rate_key: str = "rl:unused",
    rate_limit: int = 0,
    rate_window: int = 60,
) -> tuple[str | None, bool, int, int]:
    """One round trip: (optionally) count the request against a rate limit, GET the
    cached URL and, if it is a plain active link, buffer the click.

    Returns ``(cached_value_or_None, click_was_buffered, rate_count, rate_ttl)``.
    When ``rate_limit > 0`` and the count exceeds it, the lookup is skipped
    (``cached`` is None, nothing buffered) and the caller should answer 429.
    """
    cached, buffered, count, ttl = await _hit_script(r)(
        keys=[
            f"url:{short_code}",
            f"clicks:count:{short_code}",
            f"clicks:events:{short_code}",
            rate_key,
        ],
        args=[
            ip_address or "",
            browser,
            device,
            referrer or "",
            datetime.now(timezone.utc).isoformat(),
            miss_sentinel,
            rate_limit,
            rate_window,
        ],
    )
    return (cached or None), bool(buffered), int(count), int(ttl)
