"""Serves the built web UI (frontend/dist) under /app, with a fallback to index.html.

Registered before the redirect router so /app never reaches /{short_code}. The UI is
optional: when frontend/dist has not been built, none of these routes exist.
"""

from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse, RedirectResponse, Response

DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"

router = APIRouter(include_in_schema=False)

# Login tokens live in localStorage, so only our own scripts may run on this page.
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; img-src 'self' data:; object-src 'none'; "
        "base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
}


def ui_available() -> bool:
    return (DIST_DIR / "index.html").is_file()


@router.get("/")
async def root() -> RedirectResponse:
    return RedirectResponse("/app/", status_code=307)


@router.get("/app")
async def app_no_slash() -> RedirectResponse:
    return RedirectResponse("/app/", status_code=307)


@router.get("/app/{path:path}")
async def serve_ui(path: str) -> Response:
    if "\x00" in path:
        return Response(status_code=404)
    root_dir = DIST_DIR.resolve()
    candidate = (root_dir / path).resolve()
    if path and candidate.is_relative_to(root_dir) and candidate.is_file():
        # Vite fingerprints everything under assets/, so it can be cached for good.
        headers = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else {"Cache-Control": "no-cache"}
        return FileResponse(candidate, headers={**SECURITY_HEADERS, **headers})
    if path.startswith("assets/") or "." in path.rsplit("/", 1)[-1]:
        return Response(status_code=404)  # a missing file, not a client-side route
    return FileResponse(root_dir / "index.html", headers={**SECURITY_HEADERS, "Cache-Control": "no-cache"})
