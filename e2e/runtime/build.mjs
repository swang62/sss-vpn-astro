import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

const fileEnv = parse(
  fs.readFileSync(path.join(repoRoot, ".env.test"), "utf8")
);

const siteUrl = fileEnv.SITE_URL;
const authUrl = fileEnv.BETTER_AUTH_URL;
const authSecret = fileEnv.BETTER_AUTH_SECRET;

if (!siteUrl || !authUrl || !authSecret) {
  throw new Error(
    "SITE_URL, BETTER_AUTH_URL and BETTER_AUTH_SECRET are required in .env.test"
  );
}

if (siteUrl !== authUrl) {
  throw new Error(
    `SITE_URL (${siteUrl}) and BETTER_AUTH_URL (${authUrl}) must match`
  );
}

const buildEnv = {
  ASTRO_TELEMETRY_DISABLED: "1",
  BETTER_AUTH_SECRET: authSecret,
  BETTER_AUTH_URL: authUrl,
  HOME: process.env.HOME ?? "",
  NODE_ENV: "production",
  PATH: process.env.PATH ?? "",
  SITE_URL: siteUrl,
  TMPDIR: process.env.TMPDIR ?? os.tmpdir(),
};

const astroBin = path.join(
  repoRoot,
  "node_modules",
  "astro",
  "bin",
  "astro.mjs"
);

const developerEnvFiles = fs
  .readdirSync(repoRoot)
  .filter(
    (name) =>
      name === ".env" ||
      (name.startsWith(".env.") &&
        name !== ".env.test" &&
        name !== ".env.example")
  );

const copyItems = [
  "astro.config.mjs",
  "package.json",
  "public",
  "sentry.client.config.js",
  "sentry.server.config.js",
  "src",
  "tsconfig.json",
  "node_modules",
];

function copyTree(source, target) {
  const args =
    process.platform === "darwin"
      ? ["-cR", ...source.map((item) => path.join(repoRoot, item)), target]
      : [
          "-a",
          "--reflink=auto",
          ...source.map((item) => path.join(repoRoot, item)),
          target,
        ];

  const result = spawnSync("cp", args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Failed to isolate build sources (exit ${result.status})`);
  }
}

function verifyBuildOutput(distDir, isolated) {
  const serverEntry = path.join(distDir, "server", "entry.mjs");
  const clientIndex = path.join(distDir, "client", "index.html");
  if (!fs.existsSync(serverEntry) || !fs.existsSync(clientIndex)) {
    throw new Error("Astro build did not produce server/client output");
  }
  if (!fs.readFileSync(serverEntry, "utf8").includes(siteUrl)) {
    throw new Error("Build server output does not contain the shared SITE_URL");
  }
  if (!fs.readFileSync(clientIndex, "utf8").includes(siteUrl)) {
    throw new Error("Build client output does not contain the shared SITE_URL");
  }
  console.log(
    `E2E build completed (${isolated ? "isolated" : "clean checkout"}), SITE_URL=${siteUrl}`
  );
}

const startedAt = Date.now();
let buildRoot = repoRoot;
let cloneRoot;

try {
  if (developerEnvFiles.length > 0) {
    const tempBase = process.env.RUNNER_TEMP || "/tmp";
    cloneRoot = fs.mkdtempSync(path.join(tempBase, "sss-vpn-build-"));
    buildRoot = cloneRoot;
    copyTree(copyItems, cloneRoot);
  }

  const result = spawnSync(process.execPath, [astroBin, "build"], {
    cwd: buildRoot,
    env: buildEnv,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`Astro build failed with exit code ${result.status}`);
  }

  if (buildRoot !== repoRoot) {
    const builtDist = path.join(buildRoot, "dist");
    const repoDist = path.join(repoRoot, "dist");
    fs.rmSync(repoDist, { force: true, recursive: true });
    fs.cpSync(builtDist, repoDist, { recursive: true });
  }

  verifyBuildOutput(path.join(repoRoot, "dist"), buildRoot !== repoRoot);
} finally {
  if (cloneRoot) {
    fs.rmSync(cloneRoot, { force: true, recursive: true });
  }
}

console.log(`E2E build elapsed: ${Date.now() - startedAt}ms`);
