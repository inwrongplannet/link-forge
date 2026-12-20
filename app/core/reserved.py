"""Single-segment paths that belong to the application, not to short links."""

RESERVED_PATHS = frozenset({"health", "ready", "metrics", "docs", "redoc", "openapi", "app", "api"})
