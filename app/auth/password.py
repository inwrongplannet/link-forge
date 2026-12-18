import asyncio
from concurrent.futures import ThreadPoolExecutor

import bcrypt

from app.database.config import settings


def hash_password(plain_password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))


# bcrypt costs ~250ms of CPU per call and releases the GIL. Calling it directly in an
# ``async def`` handler blocks the whole event loop (every redirect on that worker
# stalls), so hashing runs on a small dedicated thread pool instead. The pool size
# also caps concurrent hashes per worker, leaving CPU free for the hot path; extra
# register/login requests simply queue in the executor.
_EXECUTOR = ThreadPoolExecutor(max_workers=settings.bcrypt_workers, thread_name_prefix="bcrypt")


class AuthBusyError(Exception):
    """Too many password hashes already queued on this worker; the client should retry."""


_pending = 0  # hashes queued or running on this worker (touched only from its event loop)


async def _run(fn, *args):
    global _pending
    if _pending >= settings.bcrypt_max_pending:
        # Fail fast instead of parking the request (and its concurrency slot) behind a
        # long hash queue: a sign-up storm must not starve redirects.
        raise AuthBusyError
    _pending += 1
    try:
        return await asyncio.get_running_loop().run_in_executor(_EXECUTOR, fn, *args)
    finally:
        _pending -= 1


async def hash_password_async(plain_password: str) -> str:
    return await _run(hash_password, plain_password)


async def verify_password_async(plain_password: str, password_hash: str) -> bool:
    return await _run(verify_password, plain_password, password_hash)
