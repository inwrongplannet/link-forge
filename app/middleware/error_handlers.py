import logging

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError

from app.auth.password import AuthBusyError
from sqlalchemy.exc import SQLAlchemyError



logger = logging.getLogger(__name__)


def _error_response(
    *,
    status_code: int,
    error: str,
    message: str,
    details: list[dict[str, object]] | None = None,
) -> JSONResponse:
    payload: dict[str, object] = {"error": error, "message": message}
    if details:
        payload["details"] = details
    return JSONResponse(status_code=status_code, content=payload)


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(SQLAlchemyError)
    async def handle_sqlalchemy_error(_: Request, exc: SQLAlchemyError) -> JSONResponse:
        logger.error(f"Database error: {exc}")
        return _error_response(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            error="database_error",
            message="An internal database error occurred.",
        )

    @app.exception_handler(AuthBusyError)
    async def handle_auth_busy(_: Request, __: AuthBusyError) -> JSONResponse:
        response = _error_response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error="auth_busy",
            message="Too many sign-ins in progress, retry shortly.",
        )
        response.headers["Retry-After"] = "1"
        return response

    @app.exception_handler(RedisError)
    async def handle_redis_error(request: Request, exc: RedisError) -> JSONResponse:
        # Redis timeouts mean the worker is saturated or Redis is down: tell the
        # client to retry (503) instead of reporting a server bug (500).
        logger.warning("Redis error on %s %s: %r", request.method, request.url.path, exc)
        response = _error_response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error="cache_unavailable",
            message="Service is temporarily overloaded, retry shortly.",
        )
        response.headers["Retry-After"] = "1"
        return response

    @app.exception_handler(Exception)
    async def handle_general_exception(_: Request, exc: Exception) -> JSONResponse:
        logger.error(f"Unexpected error: {exc}", exc_info=True)
        return _error_response(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            error="internal_error",
            message="An unexpected error occurred.",
        )

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation(
        _: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = [
            {"field": ".".join(map(str, error["loc"])), "message": error["msg"]}
            for error in exc.errors()
        ]
        return _error_response(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error="validation_error",
            message="Request validation failed.",
            details=details,
        )
