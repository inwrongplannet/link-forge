"""Pre-seed users for the Locust run so it measures steady-state traffic, not a sign-up stampede.

Registers N users (throttled to what bcrypt can sustain), logs each in, creates one short link per
user and writes {token, short_code} entries to loadtests/.locust_users.json (gitignored).
Access tokens last 15 minutes, so run this right before the Locust run.

Usage: python loadtests/seed_users.py [--host http://localhost:8080] [--count 500] [--concurrency 4]
"""
import argparse
import json
import random
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(__file__).parent / ".locust_users.json"


def call(host, path, body, token=None, attempts=15):
    for _ in range(attempts):
        req = urllib.request.Request(
            host + path, data=json.dumps(body).encode(), method="POST",
            headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code == 409:
                return 409, {}
            if e.code not in (429, 500, 503):
                raise
        except urllib.error.URLError:
            pass
        time.sleep(random.uniform(0.5, 2))
    raise RuntimeError(f"gave up on {path}")


def seed_one(host, _):
    name = f"seed_{uuid.uuid4().hex[:10]}"
    email, password = f"{name}@example.com", "password123"
    call(host, "/api/v1/auth/register", {"username": name, "email": email, "password": password})
    _, login = call(host, "/api/v1/auth/login", {"email": email, "password": password})
    token = login["access_token"]
    _, url = call(host, "/api/v1/urls", {"original_url": "https://example.com"}, token)
    return {"token": token, "short_code": url["short_code"]}


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="http://localhost:8080")
    p.add_argument("--count", type=int, default=500)
    p.add_argument("--concurrency", type=int, default=4)
    a = p.parse_args()
    t0 = time.time()
    with ThreadPoolExecutor(a.concurrency) as ex:
        users = list(ex.map(lambda i: seed_one(a.host, i), range(a.count)))
    OUT.write_text(json.dumps(users))
    print(f"seeded {len(users)} users in {time.time() - t0:.0f}s -> {OUT}")
