#!/usr/bin/env node
import { webcrypto } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const PBKDF2_ITERATIONS = 100_000;
const DB_NAME = "goodtime-db";

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPassword(password) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const derivedBits = await webcrypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  const saltHex = bytesToHex(salt);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${saltHex}$${hashHex}`;
}

function findLocalD1SqlitePath() {
  const dir = resolve(
    process.cwd(),
    ".wrangler/state/v3/d1/miniflare-D1DatabaseObject",
  );
  const files = readdirSync(dir).filter(
    (f) => f.endsWith(".sqlite") && f !== "metadata.sqlite",
  );
  if (!files.length) {
    throw new Error(
      `找不到本機 D1 SQLite 檔案（目錄：${dir}），請先執行一次建置或 migration。`,
    );
  }
  return resolve(dir, files[0]);
}

function sqlEscape(str) {
  return str.replace(/'/g, "''");
}

function runLocalSqlite(dbPath, sql) {
  return execFileSync("sqlite3", [dbPath, sql], { encoding: "utf8" }).trim();
}

function runRemoteD1(sql) {
  const wranglerBin = resolve(
    process.cwd(),
    "node_modules/wrangler/bin/wrangler.js",
  );
  const configPath = resolve(process.cwd(), "dist/server/wrangler.json");
  const args = [wranglerBin, "d1", "execute", DB_NAME, "--remote", "--command", sql];
  if (existsSync(configPath)) {
    args.push("--config", configPath);
  }
  return execFileSync("node", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const isRemote = rawArgs.includes("--remote");
  const args = rawArgs.filter((a) => a !== "--remote");
  const [cmd, arg1, arg2] = args;

  if (cmd === "list") {
    const sql =
      "SELECT id, email, datetime(created_at/1000, 'unixepoch', '+8 hours') AS created_tw FROM users ORDER BY created_at;";
    if (isRemote) {
      console.log(runRemoteD1(sql));
    } else {
      const dbPath = findLocalD1SqlitePath();
      const out = runLocalSqlite(dbPath, sql);
      console.log(out || "(目前本機尚無管理員帳號)");
    }
    return;
  }

  if (cmd === "delete" && arg1) {
    const email = arg1.trim().toLowerCase();
    const sql = `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE lower(email) = '${sqlEscape(email)}'); DELETE FROM users WHERE lower(email) = '${sqlEscape(email)}';`;
    if (isRemote) {
      runRemoteD1(sql);
      console.log(`[雲端 Remote] 已刪除帳號（及其所有有效登入 Session）：${email}`);
    } else {
      const dbPath = findLocalD1SqlitePath();
      runLocalSqlite(dbPath, `PRAGMA foreign_keys = ON; ${sql}`);
      console.log(`[本機 Local] 已刪除帳號（及其所有有效登入 Session）：${email}`);
    }
    return;
  }

  if ((cmd === "create" || cmd === "passwd") && arg1 && arg2) {
    const email = arg1.trim().toLowerCase();
    const password = arg2;
    const hash = await hashPassword(password);
    const now = Date.now();
    const id = webcrypto.randomUUID();

    if (isRemote) {
      const upsertSql = `INSERT INTO users (id, email, password_hash, created_at) VALUES ('${sqlEscape(id)}', '${sqlEscape(email)}', '${sqlEscape(hash)}', ${now}) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash;`;
      runRemoteD1(upsertSql);
      console.log(`[雲端 Remote] 已建立或更新管理員帳號：${email}`);
      return;
    }

    const dbPath = findLocalD1SqlitePath();
    const existingId = runLocalSqlite(
      dbPath,
      `SELECT id FROM users WHERE lower(email) = '${sqlEscape(email)}' LIMIT 1;`,
    );

    if (existingId) {
      runLocalSqlite(
        dbPath,
        `UPDATE users SET password_hash = '${sqlEscape(hash)}' WHERE id = '${sqlEscape(existingId)}';`,
      );
      console.log(`[本機 Local] 已更新帳號密碼：${email} (id: ${existingId})`);
    } else {
      runLocalSqlite(
        dbPath,
        `INSERT INTO users (id, email, password_hash, created_at) VALUES ('${sqlEscape(id)}', '${sqlEscape(email)}', '${sqlEscape(hash)}', ${now});`,
      );
      console.log(`[本機 Local] 已建立管理員帳號：${email} (id: ${id})`);
    }
    return;
  }

  console.log(`用法：
  # 本機資料庫（Local）：
  node scripts/manage-user.mjs list
  node scripts/manage-user.mjs create <email> <password>
  node scripts/manage-user.mjs delete <email>

  # 雲端正式資料庫（Cloudflare D1 Remote，於指令最後加上 --remote）：
  node scripts/manage-user.mjs list --remote
  node scripts/manage-user.mjs create <email> <password> --remote
  node scripts/manage-user.mjs delete <email> --remote`);
}

main().catch((e) => {
  console.error(e.stderr || e.message || e);
  process.exit(1);
});
