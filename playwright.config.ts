import path from "node:path";
import { defineConfig } from "@playwright/test";
import { loadE2eConfig } from "./e2e/runtime/config";

const config = loadE2eConfig();
const tempBase = process.env.RUNNER_TEMP || "/tmp";

export default defineConfig({
  expect: {
    timeout: 5_000,
  },
  forbidOnly: !!process.env.CI,
  fullyParallel: false,
  globalSetup: "./e2e/setup.ts",
  outputDir: path.join(tempBase, "sss-vpn-chrome-e2e-artifacts"),
  projects: [
    {
      name: "chrome",
      use: {
        baseURL: config.baseURL,
        channel: "chrome",
        launchOptions: {
          args: [
            "--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE 127.0.0.1",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-default-apps",
            "--disable-sync",
            "--metrics-recording-only",
            "--no-first-run",
          ],
        },
        screenshot: "only-on-failure",
        trace: "retain-on-failure",
        video: "off",
      },
    },
  ],
  reporter: [["list"]],
  retries: 0,
  testDir: "./e2e",
  timeout: 30_000,
  use: {
    headless: true,
  },
  workers: 2,
});
