import fs from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import { configDefaults, defineConfig } from "vitest/config";

const testEnv = parse(
  fs.readFileSync(path.resolve(__dirname, ".env.test"), "utf8")
);

process.env = {
  ...process.env,
  ...testEnv,
};

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    env: testEnv,
    exclude: [...configDefaults.exclude, "e2e/**", "playwright.config.ts"],
    fileParallelism: false,
    globals: true,
    globalSetup: ["./vitest.setup.ts"],
  },
});
