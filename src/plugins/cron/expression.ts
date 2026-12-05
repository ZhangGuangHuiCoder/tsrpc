import { useException } from "../../shared";

// 1. Common presets
// 1. 通用预设
/**
 * Common cron expression presets
 * 常用 cron 表达式预设
 */
export const CronExpression = {
  /**
   * Every second
   * 每秒
   */
  EVERY_SECOND: "* * * * * *",
  /**
   * Every 5 seconds
   * 每 5 秒
   */
  EVERY_5_SECONDS: "*/5 * * * * *",
  /**
   * Every 10 seconds
   * 每 10 秒
   */
  EVERY_10_SECONDS: "*/10 * * * * *",
  /**
   * Every 30 seconds
   * 每 30 秒
   */
  EVERY_30_SECONDS: "*/30 * * * * *",
  /**
   * Every minute
   * 每分钟
   */
  EVERY_MINUTE: "0 * * * * *",
  /**
   * Every 5 minutes
   * 每 5 分钟
   */
  EVERY_5_MINUTES: "0 */5 * * * *",
  /**
   * Every 10 minutes
   * 每 10 分钟
   */
  EVERY_10_MINUTES: "0 */10 * * * *",
  /**
   * Every 30 minutes
   * 每 30 分钟
   */
  EVERY_30_MINUTES: "0 */30 * * * *",
  /**
   * Every hour
   * 每小时
   */
  EVERY_HOUR: "0 0 * * * *",
  /**
   * Every day at midnight
   * 每天午夜
   */
  EVERY_DAY_AT_MIDNIGHT: "0 0 0 * * *",
  /**
   * Every day at noon
   * 每天中午
   */
  EVERY_DAY_AT_NOON: "0 0 12 * * *",
  /**
   * Every Sunday at midnight
   * 每周日午夜
   */
  EVERY_WEEK: "0 0 0 * * 0",
  /**
   * At midnight on the 1st of every month
   * 每月 1 日午夜
   */
  EVERY_MONTH: "0 0 0 1 * *",
} as const;

// 2. Field parsing
// 2. 字段解析
/**
 * Valid closed interval for a single field
 * 单个字段的有效闭区间
 */
type Bound = { readonly min: number; readonly max: number };

/**
 * Valid closed intervals for the six fields, in expression order (second minute hour day-of-month month day-of-week)
 * 六个字段的有效闭区间，按表达式顺序排列（秒 分 时 日 月 周）
 */
const FIELD_BOUNDS: readonly Bound[] = [
  { min: 0, max: 59 },
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 7 },
];

/**
 * Forward scan limit for next() in days: 8 years, covering the longest gap around a non-leap century for `February 29`
 * next() 的向前扫描上限（单位：天）：8 年，覆盖非闰世纪附近 `February 29` 的最长间隔
 */
const MAX_LOOKAHEAD_DAYS = 2922;

/**
 * Accept only decimal non-negative integers, excluding implicit conversions such as `0x10`, ` 5`, and an empty string
 * 只接受十进制非负整数，排除 `0x10`、` 5` 和空字符串等隐式转换
 */
function toInt(part: string, raw: string): number {
  if (!/^\d+$/.test(part)) useException(`Invalid field: ${raw}`);
  return Number(part);
}

/**
 * Expand asterisks, ranges, steps, and comma lists into ascending values
 * 将星号、区间、步长和逗号列表展开为升序值
 */
function expandField(raw: string, { min, max }: Bound): number[] {
  const values = new Set<number>();

  for (const part of raw.split(",")) {
    const segments = part.split("/");
    if (segments.length > 2) useException(`Invalid field: ${part}`);
    /**
     * Step, default 1
     * 步长，默认为 1
     */
    const step = segments[1] === undefined ? 1 : toInt(segments[1], part);
    if (step < 1) useException(`Invalid step: ${part}`);

    const range = segments[0]!;
    let start: number;
    let end: number;

    if (range === "*") {
      start = min;
      end = max;
    } else {
      const bounds = range.split("-");
      if (bounds.length > 2) useException(`Invalid field: ${part}`);
      start = toInt(bounds[0]!, part);
      // Vixie semantics: `5/10` means `5-max/10` (every 10 starting at 5); only a bare `5` without a step is a single value
      // Vixie 语义：`5/10` 表示 `5-max/10`（从 5 开始每隔 10 一次）；只有不带步长的 `5` 才表示单个值
      end = bounds[1] !== undefined ? toInt(bounds[1], part) : segments[1] !== undefined ? max : start;
    }

    if (start < min || end > max || start > end) useException(`Out of range: ${part}`);

    for (let n = start; n <= end; n += step) values.add(n);
  }

  return [...values].sort((a, b) => a - b);
}

// 3. Parser
// 3. 解析器
/**
 * First value ≥ current in an ascending list; if none, carry to the next higher field
 * 升序列表中第一个大于等于 current 的值；若不存在，则进位到更高位字段
 */
function nextAtOrAfter(values: readonly number[], current: number): number | undefined {
  return values.find((value) => value >= current);
}

/**
 * Second-level cron parser: a 6-field expression (second minute hour day-of-month month day-of-week) that computes the next trigger time (internal, used by CronService).
 * When both day-of-month and day-of-week are constrained, both must match (intersection); fields match wall-clock time in the process timezone (`TZ`), with no special DST handling.
 *
 * 秒级 cron 解析器：解析 6 段表达式（秒 分 时 日 月 周），用于计算下一次触发时间（内部使用，供 CronService 调用）。
 * 当“日”和“周”同时受限时，两者都必须匹配（取交集）；各字段按进程时区（`TZ`）的挂钟时间匹配，不对夏令时做特殊处理。
 */
export class CronParser {
  /**
   * Raw 6-field expression
   * 原始的 6 段表达式
   */
  readonly expression: string;
  readonly #second: readonly number[];
  readonly #minute: readonly number[];
  readonly #hour: readonly number[];
  readonly #dayOfMonth: ReadonlySet<number>;
  readonly #month: ReadonlySet<number>;
  readonly #dayOfWeek: ReadonlySet<number>;

  /**
   * Parse an expression; throws Error if invalid
   * 解析表达式；无效时抛出 Error
   */
  constructor(expression: string) {
    this.expression = expression;
    const parts = expression.trim().split(/\s+/);
    if (parts.length !== FIELD_BOUNDS.length) useException(`Expected ${FIELD_BOUNDS.length} fields, got ${parts.length}`);
    const [second, minute, hour, dayOfMonth, month, dayOfWeek] = parts.map((part, i) => expandField(part, FIELD_BOUNDS[i]!)) as [number[], number[], number[], number[], number[], number[]];
    this.#second = second;
    this.#minute = minute;
    this.#hour = hour;
    this.#dayOfMonth = new Set(dayOfMonth);
    this.#month = new Set(month);
    // Sunday can be 0 or 7: normalize both to 0
    // 周日可以是 0 或 7：两者都归一化为 0
    this.#dayOfWeek = new Set(dayOfWeek.map((day) => day % 7));
  }

  /**
   * Scan for the next trigger starting from the next second after now; return null if none is found
   * 从当前时刻的下一秒开始向后扫描下一次触发；找不到时返回 null
   */
  next(): Date | null {
    const cursor = new Date();
    cursor.setMilliseconds(0);
    cursor.setSeconds(cursor.getSeconds() + 1);
    const limit = cursor.getTime() + MAX_LOOKAHEAD_DAYS * 86_400_000;

    while (cursor.getTime() <= limit) {
      // Month doesn't match: jump to the 1st of next month at midnight
      // 月份不匹配：跳到下个月 1 日的午夜
      if (!this.#month.has(cursor.getMonth() + 1)) {
        cursor.setMonth(cursor.getMonth() + 1, 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }
      // Day-of-month or day-of-week doesn't match: jump to midnight of the next day
      // “日”或“周”不匹配：跳到次日的午夜
      if (!this.#dayOfMonth.has(cursor.getDate()) || !this.#dayOfWeek.has(cursor.getDay())) {
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }

      const hour = nextAtOrAfter(this.#hour, cursor.getHours());
      if (hour === undefined) {
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }
      if (hour > cursor.getHours()) {
        cursor.setHours(hour, 0, 0, 0);
        continue;
      }

      const minute = nextAtOrAfter(this.#minute, cursor.getMinutes());
      if (minute === undefined) {
        cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
        continue;
      }
      if (minute > cursor.getMinutes()) {
        cursor.setMinutes(minute, 0, 0);
        continue;
      }

      const second = nextAtOrAfter(this.#second, cursor.getSeconds());
      if (second === undefined) {
        cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
        continue;
      }

      cursor.setSeconds(second, 0);
      return cursor;
    }

    return null;
  }
}
