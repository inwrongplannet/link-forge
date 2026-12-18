"""Redis-backed fixed-window rate limiting.

Used as a FastAPI dependency: ``Depends(rate_limit("login", "rate_limit_auth_per_minute"))``.
The counter lives in Redis so limits are shared across uvicorn workers. One Lua
call (INCR + EXPIRE) per request keeps it to a single round trip. If Redis is
unavailable the limiter fails open: availability beats strictness.

Keying: requests with a valid bearer token are limited per user (JWT ``sub``,
decoded without a DB hit); everything else is limited per client IP. A limit of
0 disables that scope (used for load tests).
"""

import logging
import time

import jwt
from fastapi import HTTPException, Request, Response

import app.cache.redis_client as redis_module
from app.auth.jwt import decode_token
from app.database.config import settings

logger = logging.getLogger("linkforge.ratelimit")

WINDOW_SECONDS = 60

_LUA = """
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {c, redis.call('TTL', KEYS[1])}
"""

# Kept as a module-level flag so tests can switch limiting on/off.
enabled = True


def identity_for(authorization: str, client_host: str | None) -> str:
    """Per-user key for requests with a valid bearer token, otherwise per client IP."""
    if authorization.lower().startswith("bearer "):
        try:
            return f"user:{decode_token(authorization[7:]).get('sub')}"
        except jwt.PyJWTError:
            pass
    return f"ip:{client_host or 'unknown'}"


def rate_headers(limit: int, count: int, ttl: int) -> dict[str, str]:
    return {
        "X-RateLimit-Limit": str(limit),
        "X-RateLimit-Remaining": str(max(limit - count, 0)),
        "X-RateLimit-Reset": str(int(time.time()) + (ttl if ttl > 0 else WINDOW_SECONDS)),
    }


async def consume(scope_name: str, identity: str, limit: int) -> tuple[bool, dict[str, str], int] | None:
    """Count one request. Returns ``(allowed, headers, retry_after)``, or None when
    limiting is off or Redis is unavailable (fail open)."""
    if not enabled or limit <= 0:
        return None
    key = f"rl:{scope_name}:{identity}"
    try:
        count, ttl = await redis_module.async_redis_client.eval(_LUA, 1, key, WINDOW_SECONDS)
    except Exception:
        logger.warning("Rate limiter unavailable; failing open", exc_info=True)
        return None
    ttl = ttl if ttl > 0 else WINDOW_SECONDS
    return count <= limit, rate_headers(limit, count, ttl), ttl


def rate_limit(scope: str, limit_setting: str):
    async def dependency(request: Request, response: Response) -> None:
        if request.scope.get("rate_limit_done"):  # already counted by the redirect fast path
            return
        limit = getattr(settings, limit_setting)
        result = await consume(
            scope,
            identity_for(request.headers.get("authorization", ""), request.client.host if request.client else None),
            limit,
        )
        if result is None:
            return
        allowed, headers, ttl = result
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded",
                headers={**headers, "Retry-After": str(ttl)},
            )
        response.headers.update(headers)

    return dependency
