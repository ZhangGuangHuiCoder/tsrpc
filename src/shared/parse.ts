import { useException } from "./error";

// 1. Size strings
// 1. 容量字符串
/**
 * Unit-to-byte multipliers (base 1024)
 * 单位到字节的换算倍数（以 1024 为基数）
 */
const SIZE_FACTORS = {
  b: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
  pb: 1024 ** 5,
  eb: 1024 ** 6,
} as const;
type SizeUnit = keyof typeof SIZE_FACTORS;
/**
 * Match size strings such as `2mb` / `512kb`; units are lowercase and adjacent to the number
 * 匹配 `2mb` / `512kb` 之类的容量字符串；单位为小写且紧跟数字
 */
const SIZE_RE = /^(\d+(?:\.\d+)?)(b|kb|mb|gb|tb|pb|eb)?$/;

/**
 * Parse size strings such as `2mb` / `512kb` / `1gb`, returning bytes
 * 解析 `2mb` / `512kb` / `1gb` 之类的容量字符串，返回字节数
 */
export function parseByteSize(value: string, label = "size"): number {
  const match = SIZE_RE.exec(value.trim());
  const amount = match?.[1];
  if (amount === undefined) useException(`Invalid ${label}: ${value}`);
  const unit = (match?.[2] ?? "b") as SizeUnit;
  const result = Math.floor(Number(amount) * SIZE_FACTORS[unit]);
  if (!Number.isSafeInteger(result)) useException(`${label} exceeds safe integer range: ${value}`);
  return result;
}

// 2. Duration strings
// 2. 时长字符串
/**
 * Unit-to-seconds multipliers; no unit means seconds
 * 单位到秒的换算倍数；不带单位表示秒
 */
const DURATION_FACTORS = {
  ms: 1 / 1000,
  s: 1,
  m: 60,
  h: 60 * 60,
  d: 24 * 60 * 60,
  w: 7 * 24 * 60 * 60,
} as const;
type DurationUnit = keyof typeof DURATION_FACTORS;
/**
 * Match duration strings such as `7d` / `1h` / `30m` / `60s` / `500ms`; units are lowercase and adjacent to the number
 * 匹配 `7d` / `1h` / `30m` / `60s` / `500ms` 之类的时长字符串；单位为小写且紧跟数字
 */
const DURATION_RE = /^(\d+(?:\.\d+)?)(ms|s|m|h|d|w)?$/;

/**
 * Parse duration strings such as `7d` / `1h` / `30m`, returning seconds (may be fractional, e.g. `500ms` → 0.5)
 * 解析 `7d` / `1h` / `30m` 之类的时长字符串，返回秒数（可能是小数，例如 `500ms` → 0.5）
 */
export function parseDurationSec(value: string, label = "duration"): number {
  const match = DURATION_RE.exec(value.trim());
  const amount = match?.[1];
  if (amount === undefined) useException(`Invalid ${label}: ${value}`);
  const unit = (match?.[2] ?? "s") as DurationUnit;
  const result = Number(amount) * DURATION_FACTORS[unit];
  if (!Number.isFinite(result) || result < 0) useException(`Invalid ${label}: ${value} (must be a non-negative finite number)`);
  return result;
}

// 3. URL paths
// 3. URL 路径
/**
 * Normalize a URL path: trim whitespace, add a leading `/`, remove trailing `/`; an empty string becomes `/`
 * 规范化 URL 路径：去除首尾空白，补上开头的 `/`，去掉结尾的 `/`；空字符串变为 `/`
 */
export function normalizePath(path: string | undefined): string {
  const trimmed = (path ?? "").trim() || "/";
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash.replace(/\/+$/, "") || "/";
}

/**
 * Whether pathname equals prefix or is under it
 * pathname 是否等于 prefix 或位于其之下
 */
export function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
