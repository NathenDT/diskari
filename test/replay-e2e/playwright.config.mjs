import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "replay.spec.mjs",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  outputDir: "../../output/playwright",
  use: {
    baseURL: "http://127.0.0.1:3107",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    cwd: "../..",
    command: "pnpm --filter @diskari/web exec next dev --hostname 127.0.0.1 --port 3107",
    url: "http://127.0.0.1:3107/sign-in",
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
