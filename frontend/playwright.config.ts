import { defineConfig, devices } from "@playwright/test";

// Browser smoke tests for the web app. See docs/testing.md.
// By default the config starts the app itself (FastAPI serving frontend/dist) with the
// rate limits off. Set E2E_BASE_URL to test an app that is already running instead.
const port = process.env.E2E_PORT ?? "8123";
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    {
      name: "chromium",
      // E2E_BROWSER_CHANNEL=chrome uses an installed Google Chrome instead of Playwright's download.
      use: { ...devices["Desktop Chrome"], channel: process.env.E2E_BROWSER_CHANNEL },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: `${process.env.E2E_PYTHON ?? "python"} -m uvicorn app.main:app --host 127.0.0.1 --port ${port} --no-access-log`,
        cwd: "..",
        url: `${baseURL}/app/`,
        reuseExistingServer: false,
        env: {
          BASE_URL: baseURL,
          RATE_LIMIT_AUTH_PER_MINUTE: "0",
          RATE_LIMIT_API_PER_MINUTE: "0",
          RATE_LIMIT_REDIRECT_PER_MINUTE: "0",
        },
      },
});
