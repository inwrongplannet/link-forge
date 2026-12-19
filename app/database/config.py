from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://abhishek:user1234@127.0.0.1:5432/link_forge"
    redis_url: str = "redis://localhost:6379/0"
    # Rate limits per minute (0 disables). Auth is per IP; API is per user; redirects per IP.
    rate_limit_auth_per_minute: int = 20
    rate_limit_api_per_minute: int = 120
    rate_limit_redirect_per_minute: int = 6000
    base_url: str = "http://localhost:8000"
    # Set JWT_SECRET (or JWT_SECRET_KEY); the default is public and only fit for local use.
    jwt_secret_key: str = Field(
        "supersecretkey_please_change_in_production",
        validation_alias=AliasChoices("jwt_secret_key", "jwt_secret"),
    )
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # Connection pool settings (per worker)
    pool_size: int = 20
    max_overflow: int = 20
    pool_timeout: int = 5
    pool_recycle: int = 1800
    pool_pre_ping: bool = True  # one extra SELECT 1 per connection checkout; guards against stale connections

    # Seconds an authenticated user stays cached in Redis (0 disables). Deleting a user needs invalidate_cached_user().
    auth_user_cache_ttl: int = 30

    # Concurrent bcrypt hashes per worker (hashing runs off the event loop)
    bcrypt_workers: int = 3
    bcrypt_max_pending: int = 12  # queued + running hashes per worker before login/register return 503

    # Concurrency limiter (per worker)
    max_concurrent_requests: int = 40
    concurrency_timeout: int = 5

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
DATABASE_URL = settings.database_url

