import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { hashPassword } from "better-auth/crypto";
import { createServer } from "vite";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const runDir = fs.realpathSync(process.cwd());

function tempRoots() {
  return [os.tmpdir(), "/tmp", "/private/tmp", process.env.RUNNER_TEMP]
    .filter(Boolean)
    .map((candidate) => {
      try {
        return fs.realpathSync(candidate);
      } catch {
        return path.resolve(candidate);
      }
    });
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

const dbPath = path.resolve(runDir, "test.db");
const inTemp = tempRoots().some((root) => isInside(runDir, root));

if (!inTemp) {
  throw new Error(
    `Refusing to bootstrap non-temporary DB directory: ${runDir}`
  );
}
if (path.dirname(dbPath) !== runDir || path.basename(dbPath) !== "test.db") {
  throw new Error(`Unexpected E2E DB path: ${dbPath}`);
}
if (isInside(dbPath, repoRoot) || dbPath === path.join(repoRoot, "local.db")) {
  throw new Error(`Refusing to bootstrap repository DB path: ${dbPath}`);
}

const migrationsDir = path.join(repoRoot, "src", "db", "migrations");
const migrationJournal = path.join(migrationsDir, "meta", "_journal.json");
if (!fs.existsSync(migrationsDir) || !fs.existsSync(migrationJournal)) {
  throw new Error(`Drizzle migrations not found at ${migrationsDir}`);
}

if (process.env.NODE_ENV !== "test") {
  throw new Error("E2E bootstrap requires NODE_ENV=test");
}

const vite = await createServer({
  appType: "custom",
  cacheDir: path.join(runDir, ".vite-cache"),
  configFile: false,
  envDir: runDir,
  logLevel: "error",
  mode: "test",
  resolve: {
    alias: {
      "@": path.join(repoRoot, "src"),
    },
  },
  root: repoRoot,
  server: {
    middlewareMode: true,
  },
});

try {
  const seedModule = await vite.ssrLoadModule("/src/db/seed.ts");
  await seedModule.migrate();
  await seedModule.seed();
  await seedModule.seedMockTables();
} finally {
  await vite.close();
}

if (!fs.existsSync(dbPath)) {
  throw new Error(`Expected seeded database at ${dbPath}`);
}

const client = createClient({ url: `file:${dbPath}` });
try {
  await client.execute(
    "UPDATE user SET emailVerified = 1 WHERE id = 'user-id'"
  );

  const passwordHash = await hashPassword("password");
  const seedTimestamp = 946684800;
  const resetToken = process.env.E2E_RESET_TOKEN;
  if (!resetToken) {
    throw new Error("E2E_RESET_TOKEN is required to seed password reset");
  }
  await client.execute({
    args: [
      "unverified-id",
      "test-unverified@sss-vpn.com",
      "jamie",
      "user",
      0,
      0,
      seedTimestamp,
      seedTimestamp,
    ],
    sql: `INSERT INTO user (id, email, name, role, emailVerified, banned, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING`,
  });
  await client.execute({
    args: [
      "unverified-id-account",
      "unverified-id",
      "credential",
      "unverified-id",
      passwordHash,
      seedTimestamp,
      seedTimestamp,
    ],
    sql: `INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING`,
  });
  await client.execute({
    args: [
      "e2e-reset-token-member",
      `reset-password:${resetToken}`,
      "user-id",
      4102444800,
      seedTimestamp,
      seedTimestamp,
    ],
    sql: `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING`,
  });

  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  const tableNames = new Set(tables.rows.map((row) => String(row.name)));
  for (const table of [
    "user",
    "account",
    "profile",
    "product",
    "__drizzle_migrations",
  ]) {
    if (!tableNames.has(table)) {
      throw new Error(`Migration did not create table: ${table}`);
    }
  }

  const users = await client.execute(
    "SELECT id, email, emailVerified FROM user ORDER BY id"
  );
  const products = await client.execute(
    "SELECT COUNT(*) AS count FROM product"
  );
  const profiles = await client.execute(
    "SELECT COUNT(*) AS count FROM profile"
  );
  const resetVerification = await client.execute({
    args: [`reset-password:${resetToken}`],
    sql: "SELECT identifier, value, expiresAt FROM verification WHERE identifier = ?",
  });
  if (
    resetVerification.rows.length !== 1 ||
    resetVerification.rows[0]?.value !== "user-id" ||
    Number(resetVerification.rows[0]?.expiresAt) <=
      Math.floor(Date.now() / 1000)
  ) {
    throw new Error(
      "E2E password reset token was not seeded for verified member"
    );
  }

  const usersById = new Map(users.rows.map((row) => [String(row.id), row]));
  if (
    !usersById.has("admin-id") ||
    !usersById.has("user-id") ||
    !usersById.has("unverified-id")
  ) {
    throw new Error(`Seeded users missing from ${dbPath}`);
  }
  if (Number(usersById.get("user-id")?.emailVerified) !== 1) {
    throw new Error("E2E verified member was not marked verified");
  }
  if (Number(usersById.get("unverified-id")?.emailVerified) !== 0) {
    throw new Error("E2E unverified member was not marked unverified");
  }

  const productCount = Number(products.rows[0]?.count ?? 0);
  const profileCount = Number(profiles.rows[0]?.count ?? 0);
  if (productCount !== 4 || profileCount !== 2) {
    throw new Error(
      `Unexpected seeded row counts: products=${productCount}, profiles=${profileCount}`
    );
  }

  console.log(
    JSON.stringify({
      dbPath,
      profiles: profileCount,
      products: productCount,
      users: users.rows.length,
    })
  );
} finally {
  client.close();
}
