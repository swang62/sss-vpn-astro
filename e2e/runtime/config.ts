import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";

export type Role = "member" | "unverified";

export interface Account {
  email: string;
  id: string;
  name: string;
  password: string;
}

export interface E2eConfig {
  baseURL: string;
  env: Record<string, string>;
  port: number;
  repoRoot: string;
}

export const memberAccount: Account = {
  email: "test-user@sss-vpn.com",
  id: "user-id",
  name: "jenny",
  password: "password",
};

export const unverifiedAccount: Account = {
  email: "test-unverified@sss-vpn.com",
  id: "unverified-id",
  name: "jamie",
  password: "password",
};

export const resetToken = "e2e-reset-token-member";

const accounts = {
  member: memberAccount,
  unverified: unverifiedAccount,
} satisfies Record<Role, Account>;

export function getAccount(role: Role): Account {
  return accounts[role];
}

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function requireValue(env: Record<string, string>, key: string): string {
  const value = env[key];
  if (!value) {
    throw new Error(`Missing ${key} in .env.test`);
  }
  return value;
}

export function loadE2eConfig(): E2eConfig {
  const envFile = path.join(repoRoot, ".env.test");
  const fileEnv = parse(fs.readFileSync(envFile, "utf8"));

  const siteUrl = requireValue(fileEnv, "SITE_URL");
  const authUrl = requireValue(fileEnv, "BETTER_AUTH_URL");
  const secret = requireValue(fileEnv, "BETTER_AUTH_SECRET");
  const nodeEnv = requireValue(fileEnv, "NODE_ENV");
  const logLevel = fileEnv.LOG_LEVEL || "silent";

  if (nodeEnv !== "test") {
    throw new Error(`Expected NODE_ENV=test in .env.test, received ${nodeEnv}`);
  }

  if (siteUrl !== authUrl) {
    throw new Error(
      `SITE_URL (${siteUrl}) and BETTER_AUTH_URL (${authUrl}) must match`
    );
  }

  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    throw new Error(`SITE_URL is not a valid URL: ${siteUrl}`);
  }

  if (url.protocol !== "http:") {
    throw new Error(`SITE_URL must use http for local E2E: ${siteUrl}`);
  }
  if (!loopbackHosts.has(url.hostname)) {
    throw new Error(`SITE_URL must use a loopback host: ${siteUrl}`);
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`SITE_URL must be an origin without a path: ${siteUrl}`);
  }
  if (siteUrl !== url.origin) {
    throw new Error(`SITE_URL must be normalized to ${url.origin}`);
  }

  return {
    baseURL: url.origin,
    env: {
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: siteUrl,
      LOG_LEVEL: logLevel,
      NODE_ENV: nodeEnv,
      SITE_URL: siteUrl,
    },
    port: Number(url.port || 80),
    repoRoot,
  };
}
