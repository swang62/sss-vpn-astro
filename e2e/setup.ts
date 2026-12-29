import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loginWithCredentials, writeAuthStorage } from "./runtime/auth";
import { loadE2eConfig, memberAccount, resetToken } from "./runtime/config";
import { type ProviderStub, startProviderStub } from "./runtime/provider-stub";

const RUNTIME_DIR_PREFIX = "sss-vpn-chrome-e2e-";

function tempRoots(): string[] {
  return [os.tmpdir(), "/tmp", "/private/tmp", process.env.RUNNER_TEMP]
    .filter((value): value is string => Boolean(value))
    .map((value) => {
      try {
        return fs.realpathSync(value);
      } catch {
        return path.resolve(value);
      }
    });
}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

function isTemporaryPath(target: string): boolean {
  let resolved = path.resolve(target);
  try {
    resolved = fs.realpathSync(target);
  } catch {
    const parent = path.dirname(target);
    if (fs.existsSync(parent)) {
      resolved = path.join(fs.realpathSync(parent), path.basename(target));
    }
  }
  return tempRoots().some(
    (root) => resolved === root || isInside(resolved, root)
  );
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function assertPortAvailable(host: string, port: number) {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error) => {
      reject(
        new Error(
          `E2E port ${port} on ${host} is unavailable: ${error.message}`
        )
      );
    });
    probe.listen(port, host, () => {
      probe.close(() => resolve());
    });
  });
}

async function waitForExit(child: ChildProcess, timeoutMs: number) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    new Promise<void>((resolve) => child.once("exit", () => resolve())),
    delay(timeoutMs),
  ]);
}

async function stopProcess(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  child.kill("SIGTERM");
  await waitForExit(child, 5000);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await waitForExit(child, 5000);
  }
  return child.exitCode !== null || child.signalCode !== null;
}

function shellQuote(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function writeRuntimeBootstrapConfig(runDir: string, repoRoot: string) {
  fs.writeFileSync(
    path.join(runDir, "package.json"),
    JSON.stringify({ name: "sss-vpn-e2e-runtime", private: true })
  );
  fs.symlinkSync(
    path.join(repoRoot, "node_modules"),
    path.join(runDir, "node_modules"),
    "dir"
  );
  fs.writeFileSync(
    path.join(runDir, "drizzle.config.ts"),
    `import { defineConfig } from "drizzle-kit";

export default defineConfig({
  breakpoints: true,
  casing: "camelCase",
  dbCredentials: {
    authToken: "default",
    url: "file:test.db",
  },
  dialect: "turso",
  out: ${JSON.stringify(path.join(repoRoot, "src", "db", "migrations"))},
  schema: ${JSON.stringify(path.join(repoRoot, "src", "db", "schema.ts"))},
  strict: true,
});
`
  );
}

function writePnpmShim(runDir: string, repoRoot: string) {
  const drizzleBin = path.join(
    repoRoot,
    "node_modules",
    "drizzle-kit",
    "bin.cjs"
  );
  if (!fs.existsSync(drizzleBin)) {
    throw new Error(`Missing drizzle-kit binary at ${drizzleBin}`);
  }

  const shimDir = path.join(runDir, "bin");
  fs.mkdirSync(shimDir, { mode: 0o700, recursive: true });
  const shimPath = path.join(shimDir, "pnpm");
  fs.writeFileSync(
    shimPath,
    `#!/bin/sh
set -eu
if [ "$#" -ne 2 ] || [ "$1" != "drizzle-kit" ] || [ "$2" != "migrate" ]; then
  echo "E2E pnpm shim refuses unexpected arguments: $*" >&2
  exit 64
fi
exec ${shellQuote(process.execPath)} ${shellQuote(drizzleBin)} migrate
`,
    { mode: 0o700 }
  );
  fs.chmodSync(shimPath, 0o700);
  return shimDir;
}

export default async function globalSetup() {
  const startedAt = Date.now();
  const config = loadE2eConfig();
  const repoRoot = config.repoRoot;
  const tempBase = process.env.RUNNER_TEMP || "/tmp";
  const resolvedTempBase = fs.existsSync(tempBase)
    ? fs.realpathSync(tempBase)
    : path.resolve(tempBase);

  if (!isTemporaryPath(resolvedTempBase)) {
    throw new Error(
      `Refusing to use non-temporary base directory: ${tempBase}`
    );
  }

  const distEntry = path.join(repoRoot, "dist", "server", "entry.mjs");
  if (!fs.existsSync(distEntry)) {
    throw new Error("Missing dist/server/entry.mjs; run pnpm build:e2e first");
  }
  if (!fs.readFileSync(distEntry, "utf8").includes(config.baseURL)) {
    throw new Error(
      `Build output does not contain SITE_URL ${config.baseURL}; run pnpm build:e2e`
    );
  }

  const runDir = fs.realpathSync(
    fs.mkdtempSync(path.join(resolvedTempBase, RUNTIME_DIR_PREFIX))
  );
  fs.chmodSync(runDir, 0o700);
  const isOwnRunDir =
    path.dirname(runDir) === resolvedTempBase &&
    path.basename(runDir).startsWith(RUNTIME_DIR_PREFIX) &&
    isTemporaryPath(runDir);
  if (!isOwnRunDir) {
    throw new Error(`Refusing to use unexpected runtime path: ${runDir}`);
  }
  const dbPath = path.join(runDir, "test.db");

  let stub: ProviderStub | undefined;
  let server: ChildProcess | undefined;
  let serverLog = "";
  let cleanedUp = false;

  function removeOwnRunDir() {
    if (
      path.dirname(runDir) === resolvedTempBase &&
      path.basename(runDir).startsWith(RUNTIME_DIR_PREFIX) &&
      isTemporaryPath(runDir)
    ) {
      fs.rmSync(runDir, { force: true, recursive: true });
    }
  }

  async function cleanup() {
    if (cleanedUp) {
      return { serverExited: true, stubClosed: true };
    }
    cleanedUp = true;
    const serverExited = server ? await stopProcess(server) : true;
    const stubClosed = stub
      ? await stub.close().then(
          () => true,
          () => false
        )
      : true;
    if (serverExited) {
      removeOwnRunDir();
    }
    return { serverExited, stubClosed };
  }

  try {
    writeRuntimeBootstrapConfig(runDir, repoRoot);
    const pnpmShimDir = writePnpmShim(runDir, repoRoot);
    stub = await startProviderStub();
    const activeStub = stub;

    const baseEnv: Record<string, string> = {
      ...config.env,
      E2E_PROVIDER_STUB_URL: activeStub.url,
      E2E_RESET_TOKEN: resetToken,
      E2E_RUNTIME_DIR: runDir,
      RUNNER_TEMP: resolvedTempBase,
      HOME: process.env.HOME ?? "",
      PATH: [
        pnpmShimDir,
        path.join(repoRoot, "node_modules", ".bin"),
        process.env.PATH ?? "",
      ]
        .filter(Boolean)
        .join(path.delimiter),
      TMPDIR: process.env.TMPDIR || os.tmpdir(),
    };

    const bootstrap = spawnSync(
      process.execPath,
      [path.join(repoRoot, "e2e", "runtime", "bootstrap.mjs")],
      {
        cwd: runDir,
        encoding: "utf8",
        env: baseEnv,
        timeout: 120_000,
      }
    );

    if (bootstrap.status !== 0) {
      throw new Error(
        `E2E DB bootstrap failed (exit ${bootstrap.status})\nstdout:\n${bootstrap.stdout}\nstderr:\n${bootstrap.stderr}`
      );
    }
    if (!fs.existsSync(dbPath) || !isTemporaryPath(dbPath)) {
      throw new Error(`E2E DB was not created at temporary path ${dbPath}`);
    }

    const serverEnv: Record<string, string> = {
      ...baseEnv,
      HOST: "127.0.0.1",
      PORT: String(config.port),
    };
    await assertPortAvailable(serverEnv.HOST, config.port);
    const guardUrl = pathToFileURL(
      path.join(repoRoot, "e2e", "runtime", "server-guard.mjs")
    ).href;

    server = spawn(process.execPath, ["--import", guardUrl, distEntry], {
      cwd: runDir,
      env: serverEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (chunk) => {
      serverLog += chunk.toString();
    });
    server.stderr?.on("data", (chunk) => {
      serverLog += chunk.toString();
    });

    const deadline = Date.now() + 60_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) {
        throw new Error(
          `E2E server exited before becoming ready (code ${server.exitCode})\n${serverLog}`
        );
      }
      try {
        const statusResponse = await fetch(`${config.baseURL}/api/status`);
        if (statusResponse.ok) {
          const searchResponse = await fetch(
            `${config.baseURL}/api/search-email?email=${encodeURIComponent(memberAccount.email)}`
          );
          const searchBody = (await searchResponse.json()) as {
            exists?: boolean;
          };
          if (!searchResponse.ok || !searchBody.exists) {
            throw new Error(
              `E2E server is not using seeded DB ${dbPath}\n${serverLog}`
            );
          }
          ready = true;
          break;
        }
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("not using seeded DB")
        ) {
          throw error;
        }
      }
      await delay(150);
    }

    if (!ready) {
      throw new Error(`E2E server did not become ready\n${serverLog}`);
    }
    if (server.exitCode !== null) {
      throw new Error(
        `E2E server exited after readiness (code ${server.exitCode})\n${serverLog}`
      );
    }

    const memberState = await loginWithCredentials("member");
    writeAuthStorage(runDir, "member", memberState);
    const unverifiedState = await loginWithCredentials("unverified");
    writeAuthStorage(runDir, "unverified", unverifiedState);

    process.env.E2E_PROVIDER_STUB_URL = activeStub.url;
    process.env.E2E_RUNTIME_DIR = runDir;

    console.log(
      `E2E setup ready in ${Date.now() - startedAt}ms at ${config.baseURL}`
    );
  } catch (error) {
    const result = await cleanup();
    if (!result.serverExited) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${message}\nE2E server did not exit after setup failure\n${serverLog}`
      );
    }
    throw error;
  }

  const runningStub = stub;
  if (!runningStub) {
    throw new Error("E2E provider stub was not started");
  }

  return async () => {
    let blocked: Array<{ method: string; url: string }> | undefined;
    let auditError: string | undefined;
    try {
      const response = await fetch(`${runningStub.url}/__e2e/blocked`);
      if (!response.ok) {
        throw new Error(`status ${response.status}`);
      }
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) {
        throw new Error("blocked audit response was not an array");
      }
      blocked = payload as Array<{ method: string; url: string }>;
    } catch (error) {
      auditError = error instanceof Error ? error.message : String(error);
    }

    const cleanupResult = await cleanup();
    const problems: string[] = [];
    if (auditError) {
      problems.push(
        `Failed to audit blocked server outbound requests: ${auditError}`
      );
    }
    if (blocked && blocked.length > 0) {
      const summary = blocked
        .map((item) => `${item.method} ${item.url}`)
        .join("\n");
      problems.push(`Blocked unexpected server outbound requests:\n${summary}`);
    }
    if (!cleanupResult.stubClosed) {
      problems.push("Provider stub did not close cleanly");
    }
    if (!cleanupResult.serverExited) {
      problems.push("E2E server did not exit after SIGKILL");
    }
    if (problems.length > 0) {
      throw new Error(`${problems.join("\n\n")}\n${serverLog}`);
    }
  };
}
