import { rm } from "node:fs/promises";
import { bin, cli, run } from "./lib.js";

/** 构建产物与缓存，均可由对应命令重新生成。 */
const targets = ["dist", "docs/.vitepress/.temp", "docs/.vitepress/cache", "docs/.vitepress/dist"];

/** 并行清理互不依赖的目标。 */
async function clean(): Promise<void> {
  await Promise.all(targets.map((t) => rm(t, { recursive: true, force: true })));
  await run("bun", ["fmt"]);
  await bin("tsc", "--noEmit", "-p", "tsconfig.types.json");
}

await cli(import.meta, clean);
