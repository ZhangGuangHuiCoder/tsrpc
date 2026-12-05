/**
 * Application root directory and package.json reading
 * 应用根目录与 package.json 读取
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * Resolved application root directory
 * 已解析的应用根目录
 */
let home: string | undefined;

/**
 * Resolve the application root: walk up from `process.cwd()` to find a directory containing `package.json`, falling back to cwd; resolved only once.
 * When `path` is given, return the absolute path of that path under the root.
 *
 * 解析应用根目录：从 `process.cwd()` 向上查找包含 `package.json` 的目录，找不到则回退到 cwd；只解析一次。
 * 传入 `path` 时，返回该路径在根目录下的绝对路径。
 */
export function useHome(path?: string): string {
  if (home === undefined) {
    let dir = process.cwd();
    while (!existsSync(join(dir, "package.json")) && dir !== dirname(dir)) dir = dirname(dir);
    home = existsSync(join(dir, "package.json")) ? dir : process.cwd();
  }
  return path ? resolve(join(home, path)) : home;
}

/**
 * Application root package.json contents: read on first use; empty object if missing or unparseable
 * 应用根目录的 package.json 内容：首次使用时读取；缺失或无法解析时为空对象
 */
let pkg: Record<string, unknown> | undefined;

/**
 * Read a string field from the application root package.json (e.g. `name`); return undefined if missing or not a non-empty string
 * 读取应用根目录 package.json 中的字符串字段（例如 `name`）；缺失或不是非空字符串时返回 undefined
 */
export function usePkg(field: string): string | undefined {
  if (!pkg) {
    try {
      pkg = JSON.parse(readFileSync(useHome("package.json"), "utf8")) as Record<string, unknown>;
    } catch {
      pkg = {};
    }
  }
  const value = pkg[field];
  return typeof value === "string" && value !== "" ? value : undefined;
}
