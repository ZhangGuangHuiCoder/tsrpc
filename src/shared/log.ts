/**
 * Minimal logger: wraps console with `util.styleText` coloring, with automatic TTY detection and NO_COLOR/FORCE_COLOR support.
 * Built into Node 22+, zero dependencies in production.
 *
 * 极简日志器：用 `util.styleText` 给 console 上色，自动检测 TTY，并支持 NO_COLOR/FORCE_COLOR。
 * 内置于 Node 22+，生产环境零依赖。
 */
import { styleText } from "node:util";

const COLOR = {
  debug: "gray",
  info: "green",
  warn: "yellow",
  error: "red",
} as const;

export const log = {
  error: (...args: unknown[]) => console.error(...paint("error", args)),
  warn: (...args: unknown[]) => console.warn(...paint("warn", args)),
  info: (...args: unknown[]) => console.info(...paint("info", args)),
  debug: (...args: unknown[]) => console.debug(...paint("debug", args)),
};

function paint(level: keyof typeof COLOR, args: unknown[]): unknown[] {
  return args.map((a) => (typeof a === "string" ? styleText(COLOR[level], a) : a));
}
