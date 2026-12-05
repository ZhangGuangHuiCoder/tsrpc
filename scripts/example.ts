import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cli, run } from "./lib.js";

import { generateOrmClient } from "../src/plugins/orm/index.js";

const root = resolve(import.meta.dirname, "..");
const samples = resolve(root, "samples");
const compose = "samples/compose.yaml";

// Docker 服务地址，与 samples/compose.yaml 的高位端口对应。
// 在 .env.local 中设置 DATABASE_URL / REDIS_URL 可覆盖；REDIS_URL 设为空字符串则改用 file 缓存。
const DOCKER_DATABASE_URL = "mysql://root:test_password@127.0.0.1:13307/tsrpc_samples?allowPublicKeyRetrieval=true";
const DOCKER_REDIS_URL = "redis://127.0.0.1:16379";

/** Parse a .env.local file and write KEY=VALUE entries into process.env */
function loadEnv(file: string): void {
  if (!existsSync(file)) return;
  const content = readFileSync(file, "utf8");
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    // DB / 缓存地址统一由本脚本指向 compose 服务，忽略 .env.local 里手动模式的旧值。
    // 仍可在命令行用环境变量覆盖：DATABASE_URL=... bun run example
    if (key === "DATABASE_URL" || key === "REDIS_URL") continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] ??= value;
  }
}

/** Start the sample: Docker services → sync schema → generate client → watch main.ts */
async function example(): Promise<void> {
  loadEnv(resolve(samples, ".env.local"));

  // 未手动配置时指向 compose 服务；.env.local 里设 REDIS_URL= 可显式改用 file 缓存。
  process.env.DATABASE_URL ??= DOCKER_DATABASE_URL;
  if (process.env.REDIS_URL === undefined) process.env.REDIS_URL = DOCKER_REDIS_URL;

  console.log("🐳  Starting Docker services...");
  await run("docker", ["compose", "-f", compose, "up", "-d", "--wait"]);

  // Schema sync and client generation both go through the API exposed by tsorm, no CLI involved
  // 表结构同步与客户端生成都走 tsorm 暴露的接口，不经过 CLI
  console.log("🗄  Syncing schema...");
  const { push } = await import("@ofis/tsorm/migrations");
  await push({ url: process.env.DATABASE_URL, schema: "schema.orm", cwd: samples, force: true });

  console.log("🗄  Generating tsorm client...");
  await generateOrmClient({ schema: "samples/schema.orm", out: "samples/generated/client.ts" });

  console.log("👀  Watching samples... (Ctrl+C 停止；Docker 服务保持运行，可用 docker compose down 关闭)");
  await run("bun", ["run", "--cwd", samples, "--watch", "main.ts"]);
}

await cli(import.meta, example);
