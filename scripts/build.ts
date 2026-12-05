import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bin, cli } from "./lib.js";

/**
 * Build: bundles core (the OAS UI HTML is inlined into the node entry at build time) and emits .d.ts files.
 * Outputs: dist/index.js (node), dist/browser.js (browser), .d.ts (mirroring the src directory)
 */
type Pkg = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

function readPkg(): Pkg {
  return JSON.parse(readFileSync("package.json", "utf8")) as Pkg;
}

/** External list: dependency package names and their subpaths. */
function externalsOf(pkg: Pkg): string[] {
  const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})];
  return names.flatMap((name) => [name, `${name}/*`]);
}

/** Bundle one entry into dist/ (the output name is the entry filename); on failure, throw with all build logs. */
async function bundle(entry: string, target: "node" | "browser"): Promise<void> {
  const result = await Bun.build({
    entrypoints: [join("src", entry)],
    outdir: "dist",
    format: "esm",
    target,
    external: externalsOf(readPkg()),
    minify: true,
    splitting: false,
    throw: false,
  });
  if (!result.success) {
    throw new AggregateError(result.logs, `构建 ${entry} 失败：\n${result.logs.join("\n")}`);
  }
}

/** 完整构建：清空 dist → bundle node/browser 入口 → 生成类型声明。 */
async function build(): Promise<void> {
  await rm("dist", { recursive: true, force: true });

  await Promise.all([bundle("index.ts", "node"), bundle("client/browser.ts", "browser")]);

  await bin("tsc", "-p", "tsconfig.json", "--emitDeclarationOnly");

  console.log("✅ core: dist/index.js · dist/browser.js + .d.ts");
}

await cli(import.meta, build);
