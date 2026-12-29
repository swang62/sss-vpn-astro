import fs from "node:fs";
import path from "node:path";
import { request as playwrightRequest } from "@playwright/test";
import { getAccount, loadE2eConfig, type Role } from "./config";

export type AuthStorageState = Awaited<
  ReturnType<
    Awaited<ReturnType<typeof playwrightRequest.newContext>>["storageState"]
  >
>;

function storagePath(runtimeDir: string, role: Role) {
  return path.join(runtimeDir, "auth", `${role}.json`);
}

const roleIp = {
  member: "198.51.100.10",
  unverified: "198.51.100.11",
} satisfies Record<Role, string>;

export async function loginWithCredentials(role: Role) {
  const config = loadE2eConfig();
  const account = getAccount(role);
  const api = await playwrightRequest.newContext({ baseURL: config.baseURL });
  try {
    const response = await api.post("/api/auth/sign-in/email", {
      data: { email: account.email, password: account.password },
      headers: {
        Origin: config.baseURL,
        "x-forwarded-for": roleIp[role],
      },
    });
    if (!response.ok()) {
      throw new Error(
        `Failed to sign in ${role} (${account.email}): ${response.status()} ${await response.text()}`
      );
    }
    return await api.storageState();
  } finally {
    await api.dispose();
  }
}

export function writeAuthStorage(
  runtimeDir: string,
  role: Role,
  state: AuthStorageState
) {
  const target = storagePath(runtimeDir, role);
  fs.mkdirSync(path.dirname(target), { mode: 0o700, recursive: true });
  fs.writeFileSync(target, JSON.stringify(state), { mode: 0o600 });
}

export function readAuthStorage(runtimeDir: string, role: Role) {
  return JSON.parse(
    fs.readFileSync(storagePath(runtimeDir, role), "utf8")
  ) as AuthStorageState;
}

export function runtimeDirFromEnv() {
  const runtimeDir = process.env.E2E_RUNTIME_DIR;
  if (!runtimeDir) {
    throw new Error("E2E_RUNTIME_DIR is missing; global setup did not run");
  }
  return runtimeDir;
}
