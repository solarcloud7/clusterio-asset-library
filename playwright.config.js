import {defineConfig} from "@playwright/test";

export default defineConfig({
  testDir: "./packages/plugin/test/e2e",
  testMatch: "**/*.spec.js",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  outputDir: ".local/playwright-results",
  use: {
    headless: true,
    viewport: {width: 1440, height: 1000},
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
