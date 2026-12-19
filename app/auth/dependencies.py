import json
import logging
import uuid

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.cache.redis_client as redis_module
from app.auth.jwt import decode_token
from app.database.config import settings
from app.database.session import get_async_db
from app.models.user import User

logger = logging.getLogger(__name__)

bearer_scheme = HTTPBearer()

USER_CACHE_PREFIX = "auth:user:"


def user_cache_key(user_id: str) -> str:
    return f"{USER_CACHE_PREFIX}{user_id}"


async def invalidate_cached_user(user_id) -> None:
    """Call this when a user is deleted, disabled or their username/email changes."""
    try:
        await redis_module.async_redis_client.delete(user_cache_key(str(user_id)))
    except RedisError:
        logger.warning("could not invalidate cached user %s", user_id)


async def _cached_user(user_id: str) -> User | None:
    try:
        raw = await redis_module.async_redis_client.get(user_cache_key(user_id))
    except RedisError:
        return None  # fail open to the database
    if raw is None:
        return None
    data = json.loads(raw)
    # Detached object carrying only what is cached; never add it to a session.
    return User(id=uuid.UUID(user_id), username=data["username"], email=data["email"])


async def _cache_user(user: User) -> None:
    try:
        await redis_module.async_redis_client.set(
            user_cache_key(str(user.id)),
            json.dumps({"username": user.username, "email": user.email}),
            ex=settings.auth_user_cache_ttl,
        )
    except RedisError:
        pass


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_async_db),
) -> User:
    try:
        claims = decode_token(credentials.credentials)
    except jwt.PyJWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    if claims.get("type") != "access":
        raise HTTPException(status_code=401, detail="Wrong token type")

    # A user that exists is cached for auth_user_cache_ttl seconds (0 disables), which saves a database
    # round trip on every authenticated request. A deleted user therefore stays valid for at most that
    # long unless invalidate_cached_user() is called. Only id, username and email are available on a
    # cache hit (not password_hash or created_at).
    user_id = str(claims["sub"])
    if settings.auth_user_cache_ttl > 0:
        cached = await _cached_user(user_id)
        if cached is not None:
            return cached

    # FastAPI caches get_async_db per request, so routes that also depend on it share this session
    # (one connection checkout and one transaction instead of two).
    result = await db.execute(select(User).where(User.id == claims["sub"]))
    user = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=401, detail="User no longer exists")

    if settings.auth_user_cache_ttl > 0:
        await _cache_user(user)
    return user
