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


def _identity(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        try:
            return f"user:{decode_token(auth[7:]).get('sub')}"
        except jwt.PyJWTError:
            pass
    return f"ip:{request.client.host if request.client else 'unknown'}"


def rate_limit(scope: str, limit_setting: str):
    async def dependency(request: Request, response: Response) -> None:
        limit = getattr(settings, limit_setting)
        if not enabled or limit <= 0:
            return
        key = f"rl:{scope}:{_identity(request)}"
        try:
            count, ttl = await redis_module.async_redis_client.eval(_LUA, 1, key, WINDOW_SECONDS)
        except Exception:
            logger.warning("Rate limiter unavailable; failing open", exc_info=True)
            return
        ttl = ttl if ttl > 0 else WINDOW_SECONDS
        headers = {
            "X-RateLimit-Limit": str(limit),
            "X-RateLimit-Remaining": str(max(limit - count, 0)),
            "X-RateLimit-Reset": str(int(time.time()) + ttl),
        }
        if count > limit:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded",
                headers={**headers, "Retry-After": str(ttl)},
            )
        response.headers.update(headers)

    return dependency
