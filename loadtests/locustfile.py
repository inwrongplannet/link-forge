import itertools
import json
import os
import random
import time
import uuid
from pathlib import Path

from locust import FastHttpUser, between, task

# Steady-state mode: if loadtests/.locust_users.json exists (made by loadtests/seed_users.py), every
# simulated user reuses a pre-seeded account, so the run measures normal traffic and not sign-up
# throughput (bcrypt caps that at ~9/s). Without the file, each user signs up (stampede mode).
# Set LOCUST_SIGNUP=1 to force stampede mode.
_USERS_FILE = Path(os.environ.get("LOCUST_USERS_FILE", Path(__file__).parent / ".locust_users.json"))
SEEDED = [] if os.environ.get("LOCUST_SIGNUP") else (json.loads(_USERS_FILE.read_text()) if _USERS_FILE.exists() else [])
_seeded_cycle = itertools.cycle(SEEDED) if SEEDED else None

MAX_ATTEMPTS = 10  # a user that cannot sign in stops generating authenticated traffic

class LinkForgeUser(FastHttpUser):
    wait_time = between(0.1, 0.5)
    
    def on_start(self):
        self.short_codes = []

        if _seeded_cycle is not None:
            entry = next(_seeded_cycle)
            self.auth_headers = {"Authorization": f"Bearer {entry['token']}"}
            self.has_token = True
            self.short_codes.append(entry["short_code"])
            return

        # Create a unique user for this locust instance
        user_hash = uuid.uuid4().hex[:8]
        username = f"user_{user_hash}"
        email = f"{username}@example.com"
        password = "password123"
        
        self.has_token = False
        self.auth_headers = {}

        # Register (retry on overload; 409 means an earlier attempt actually succeeded)
        for _ in range(MAX_ATTEMPTS):
            res = self.client.post("/api/v1/auth/register", json={
                "username": username,
                "email": email,
                "password": password
            })
            if res.status_code in (201, 409):
                break
            time.sleep(random.uniform(1, 3))

        # Login (retry on overload)
        for _ in range(MAX_ATTEMPTS):
            login_res = self.client.post("/api/v1/auth/login", json={
                "email": email,
                "password": password
            })
            if login_res.status_code == 200:
                token = login_res.json()["access_token"]
                self.auth_headers = {"Authorization": f"Bearer {token}"}
                self.has_token = True
                break
            time.sleep(random.uniform(1, 3))

        if not self.has_token:
            return

        # Create initial URL
        response = self.client.post("/api/v1/urls", json={"original_url": "https://example.com"}, headers=self.auth_headers)
        if response.status_code == 201:
            self.short_codes.append(response.json()["short_code"])

    @task(9)
    def follow_redirect(self):
        if self.short_codes:
            code = self.short_codes[0]
            self.client.get(f"/{code}", name="/[short_code]", allow_redirects=False)

    @task(1)
    def create_url(self):
        if not self.has_token:
            return
        response = self.client.post("/api/v1/urls", json={"original_url": "https://example.com/page"}, headers=self.auth_headers)
        if response.status_code == 201:
            self.short_codes.append(response.json()["short_code"])
