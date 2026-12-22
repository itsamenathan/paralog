import { defineConfig, devices } from "@playwright/test";

// `vp run test:e2e` (scripts/test-browsers.mjs) builds the app, then runs this
// config several times side by side, each with its own ports and directories.
const port = Number.parseInt(process.env.PARALOG_E2E_PORT || "3000", 10);
const baseURL = `http://127.0.0.1:${port}`;
const dataDir = process.env.PARALOG_E2E_DATA_DIR || ".test-data/e2e";

// Tests run against the build, which loads several times faster than the dev
// server. The service worker's spec has a server and data directory of its own;
// every other spec blocks workers.
const workerPort = Number.parseInt(process.env.PARALOG_E2E_SW_PORT || String(port + 1), 10);
const workerBaseURL = `http://127.0.0.1:${workerPort}`;
const workerSpec = "**/service-worker.spec.ts";

// What only the dev server can get wrong. It runs by itself, so the groups do
// not each start a dev server they have no use for.
const devServerSpec = "**/dev-server-files.spec.ts";
const onDevServer = process.env.PARALOG_E2E_DEV_SERVER === "1";

const testServer = (command: string, serverPort: number, directory: string) => ({
  command: `node scripts/test-server.mjs ${command}`,
  url: `http://127.0.0.1:${serverPort}`,
  timeout: 120_000,
  reuseExistingServer: false,
  env: {
    PARALOG_TEST_PORT: String(serverPort),
    PARALOG_TEST_RESET: "1",
    PARALOG_TEST_DATA_DIR: directory,
    PARALOG_TEST_PASSWORD: "paralog",
    PARALOG_TEST_AUTH_SECRET: "paralog-e2e-secret-not-for-production",
  },
});

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: process.env.PARALOG_E2E_OUTPUT_DIR || "test-results",
  // Lets a file's tests be split between groups; one worker still runs a group's tests one at a time.
  fullyParallel: true,
  workers: 1,
  reporter: "line",
  use: {
    baseURL,
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: onDevServer ? [
    { name: "dev-server", testMatch: devServerSpec },
  ] : [
    { name: "chromium", testIgnore: [workerSpec, devServerSpec], use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", testIgnore: [workerSpec, devServerSpec], use: { ...devices["Desktop Safari"] } },
    { name: "chromium-service-worker", testMatch: workerSpec, use: { ...devices["Desktop Chrome"], baseURL: workerBaseURL, serviceWorkers: "allow" } },
    { name: "webkit-service-worker", testMatch: workerSpec, use: { ...devices["Desktop Safari"], baseURL: workerBaseURL, serviceWorkers: "allow" } },
  ],
  webServer: onDevServer
    ? [testServer("serve", port, dataDir)]
    : [testServer("serve-production", port, dataDir), testServer("serve-production", workerPort, `${dataDir}-service-worker`)],
});
