import { errMessage, log, useException } from "../../shared";
import { Cache } from "../cache";
import { CronParser } from "./expression";

/**
 * Default distributed lock TTL in seconds: 5 minutes
 * 默认的分布式锁 TTL（秒）：5 分钟
 */
const DEFAULT_LOCK_TTL = 300;

/**
 * Upper bound for a single setTimeout in milliseconds: 1 day; longer waits use a heartbeat then renew, avoiding 32-bit overflow
 * 单次 setTimeout 的毫秒上限：1 天；更长的等待先用心跳再续期，避免 32 位溢出
 */
const MAX_DELAY_MS = 86_400_000;

/**
 * Job options.
 *
 * `cronTime` is the only required option; the others are optional switches.
 * The distributed lock is always applied, so a given trigger point is executed by a single instance.
 *
 * 任务选项。
 *
 * `cronTime` 是唯一必填项；其余都是可选开关。
 * 分布式锁始终生效，因此同一个触发点只会由单个实例执行。
 */
export type JobOptions = {
  /**
   * When to run: a 6-field cron expression (second minute hour day-of-month month day-of-week), e.g. "0 0 3 * * *".
   * The presets in `CronExpression` are ready-made expressions.
   *
   * 何时运行：6 段 cron 表达式（秒 分 时 日 月 周），例如 "0 0 3 * * *"。
   * `CronExpression` 中的预设是现成可用的表达式。
   */
  cronTime: string;
  /**
   * Whether the job enters the schedule automatically; default true.
   * `start: false` registers the job without starting it: it stays listed but only runs when triggered by hand.
   *
   * 任务是否自动进入调度；默认 true。
   * `start: false` 只注册任务而不启动：它仍会出现在列表中，但只会在被手动触发时执行。
   */
  start?: boolean;
  /**
   * Run once right after the app starts serving; default false
   * 应用开始提供服务后立即执行一次；默认 false
   */
  runOnInit?: boolean;
  /**
   * Validity period of the distributed lock in seconds, default 300.
   * It should exceed the longest single execution: if the lock expires mid-run, other instances will repeat the execution at the next trigger.
   *
   * 分布式锁的有效期（秒），默认 300。
   * 应大于单次执行的最长耗时：若执行中途锁已过期，其他实例会在下一次触发时重复执行。
   */
  lockTtl?: number;
};

/**
 * Scheduled task instance: must implement onTick, onComplete is optional
 * 定时任务实例：必须实现 onTick，onComplete 可选
 */
export interface IJob {
  /**
   * Business logic executed on each trigger
   * 每次触发时执行的业务逻辑
   */
  onTick(): unknown | Promise<unknown>;
  /**
   * Optional cleanup after a successful tick
   * tick 成功后的可选清理逻辑
   */
  onComplete?(): unknown | Promise<unknown>;
}

/**
 * Task class constructor carrying `@Job` metadata
 * 携带 `@Job` 元数据的任务类构造函数
 */
export type JobClass = new () => IJob;

/**
 * Snapshot of a task's current state, returned by CronTask.status()
 * 任务当前状态的快照，由 CronTask.status() 返回
 */
export type CronTaskStatus = {
  /**
   * Class name, also used as the unique identifier
   * 类名，同时用作唯一标识
   */
  name: string;
  /**
   * Lifecycle state
   * 生命周期状态
   */
  state: "stopped" | "idle" | "paused" | "destroyed";
  /**
   * Whether scheduling has been manually suspended
   * 调度是否已被手动暂停
   */
  paused: boolean;
  /**
   * Whether an execution is currently in flight
   * 当前是否有执行正在进行
   */
  running: boolean;
  /**
   * Next scheduled trigger, or null when paused / stopped / destroyed or the expression has no future run
   * 下一次计划触发时间；处于暂停、停止或销毁状态，或表达式没有未来执行计划时为 null
   */
  nextRun: Date | null;
  /**
   * The cron expression the task runs on
   * 任务运行的 cron 表达式
   */
  cronTime: string;
};

// 2. Job metadata
// 2. 任务元数据
/**
 * Weak map from class to JobOptions, avoiding pollution of constructor static properties
 * 类到 JobOptions 的 WeakMap，避免污染构造函数的静态属性
 */
const jobOptions = new WeakMap<object, JobOptions>();

/**
 * `@Job()` decorator: registers cron configuration in the class's metadata store.
 * The class is registered by handing it over to `bootstrap({ crons })`; the decorator can also be applied
 * by hand (`Job(options)(SomeClass)`) to create a job at runtime.
 *
 * `@Job()` 装饰器：在类的元数据存储中注册 cron 配置。
 * 该类通过交给 `bootstrap({ crons })` 完成注册；也可以手动应用装饰器
 * （`Job(options)(SomeClass)`）在运行时创建任务。
 *
 * @example
 * ```ts
 * @Job({ cronTime: "0 0 3 * * *" })
 * class DailyCleanup implements IJob {
 *   async onTick() {}
 * }
 * ```
 */
export function Job(options: JobOptions) {
  /**
   * Attach the cron configuration to the task class
   * 将 cron 配置附加到任务类上
   */
  return (value: JobClass, _context?: ClassDecoratorContext): void => {
    jobOptions.set(value, options);
  };
}

// 3. Individual task
// 3. 单个任务
/**
 * Write a cron log line through the shared logger, tagged with the job name
 * 通过共享日志器写一行 cron 日志，附带任务名标签
 */
function logCron(name: string, level: "error" | "warn", message: string): void {
  log[level](`[cron][${name}]`, message);
}

/**
 * A single cron task: scheduling, reentrancy guard, and start/stop lifecycle
 * 单个 cron 任务：调度、重入保护以及启动/停止生命周期
 */
class CronTask {
  /**
   * The cron expression the task runs on
   * 任务运行的 cron 表达式
   */
  readonly #cron: CronParser;
  /**
   * Whether to run once immediately when the app starts serving
   * 应用开始提供服务时是否立即执行一次
   */
  readonly #runOnInit: boolean;
  /**
   * Whether the task enters the schedule automatically
   * 任务是否自动进入调度
   */
  readonly #autoStart: boolean;
  /**
   * Distributed lock TTL in seconds
   * 分布式锁 TTL（秒）
   */
  readonly #lockTtl: number;
  readonly #run: () => unknown | Promise<unknown>;

  /**
   * Scheduling lifecycle; whether it is executing is tracked by #active
   * 调度生命周期；是否正在执行由 #active 跟踪
   */
  #life: "stopped" | "idle" | "paused" | "destroyed" = "stopped";
  #timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Current in-flight execution Promise, serving as both a reentrancy lock and a handle for stop/destroy to wait on
   * 当前执行中的 Promise，同时充当重入锁和 stop/destroy 等待所依赖的句柄
   */
  #active: Promise<void> | undefined;
  /**
   * Manual pause flag: when true, scheduling is suspended until resume() is called
   * 手动暂停标记：为 true 时调度挂起，直到调用 resume()
   */
  #paused = false;

  readonly name: string;

  constructor(name: string, options: JobOptions, run: () => unknown | Promise<unknown>) {
    this.name = name;
    this.#cron = new CronParser(options.cronTime);
    this.#runOnInit = options.runOnInit === true;
    this.#autoStart = options.start !== false;
    this.#lockTtl = options.lockTtl ?? DEFAULT_LOCK_TTL;
    this.#run = run;
  }

  /**
   * Cancel a scheduled timer
   * 取消已安排的定时器
   */
  #clearTimer(): void {
    if (this.#timer === undefined) return;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /**
   * Cleanup on retirement: clear the timer and mark as destroyed
   * 退役时的清理：清除定时器并标记为已销毁
   */
  #retire(): void {
    this.#clearTimer();
    this.#life = "destroyed";
  }

  /**
   * Schedule a timer for the target time; for waits over 1 day, use a heartbeat then renew
   * 为目标时间安排定时器；等待超过 1 天时，先用心跳再续期
   */
  #arm(at: Date): void {
    this.#clearTimer();
    const delay = Math.min(MAX_DELAY_MS, Math.max(0, at.getTime() - Date.now()));
    this.#timer = setTimeout(() => {
      // Heartbeat woke up early: just re-arm for the remaining time, no need to recalculate the schedule
      // 心跳提前唤醒：直接为剩余时间重新安排，无需重新计算调度
      if (Date.now() < at.getTime()) {
        this.#arm(at);
        return;
      }
      void this.#tick(at);
    }, delay);
  }

  /**
   * Compute and schedule the next trigger; retire the task if the expression has no future trigger
   * 计算并安排下一次触发；若表达式没有未来触发，则让任务退役
   */
  #scheduleNext(): void {
    if (this.#life !== "idle" || this.#paused) return;

    const next = this.#cron.next();
    if (next === null) {
      this.#retire();
      logCron(this.name, "warn", "The schedule has no next trigger; job disabled");
      return;
    }

    this.#arm(next);
  }

  /**
   * Trigger one execution: errors are logged only, not thrown; the Promise is attached to #active synchronously, also serving as the reentrancy lock
   * 触发一次执行：错误只记录日志，不抛出；Promise 会同步挂到 #active 上，同时也充当重入锁
   */
  async #runOnce(): Promise<void> {
    if (this.#life === "destroyed" || this.#active !== undefined) return;
    const running = (async () => {
      try {
        await this.#run();
      } catch (err) {
        logCron(this.name, "error", errMessage(err));
      }
    })();
    this.#active = running;
    try {
      await running;
    } finally {
      this.#active = undefined;
    }
  }

  /**
   * Run one scheduling tick: if busy, skip this one and reschedule; if idle, execute then schedule the next
   * 执行一次调度 tick：忙碌时跳过本次并重新安排；空闲时执行后再安排下一次
   */
  async #tick(at: Date): Promise<void> {
    if (this.#life !== "idle") return;
    if (this.#active !== undefined) {
      this.#scheduleNext();
      return;
    }

    await this.#runLocked(at);

    if (this.#life === "idle") this.#scheduleNext();
  }

  /**
   * Execute only after acquiring both locks:
   * the trigger lock is keyed by trigger time and never released explicitly — it expires automatically so a slightly slow instance will not repeat the same trigger after the task finishes;
   * the execution lock spans triggers and is released when the task ends, so a task longer than the trigger interval is not overlapped by other instances.
   *
   * 只有拿到两把锁之后才执行：
   * 触发锁以触发时间为键，且从不显式释放——它会自动过期，因此稍慢的实例在任务结束后不会重复执行同一次触发；
   * 执行锁跨越多次触发，在任务结束时释放，因此耗时超过触发间隔的任务不会被其他实例重叠执行。
   */
  async #runLocked(at: Date): Promise<void> {
    const runKey = `cron-lock:${this.name}`;
    // Trigger key uses the target time when the timer fired
    // 触发锁的键使用定时器触发时的目标时间
    if (!(await this.#tryAcquireLock(`${runKey}:${at.getTime()}`))) return;
    if (!(await this.#tryAcquireLock(runKey))) return;

    const startedAt = Date.now();
    try {
      await this.#runOnce();
    } finally {
      // If execution exceeded the lock TTL, the lock may now be held by another instance — do not delete it
      // 如果执行耗时超过了锁 TTL，此时锁可能已被其他实例持有——不要删除它
      if (Date.now() - startedAt < this.#lockTtl * 1000) await this.#releaseLock(runKey);
    }
  }

  /**
   * Try to acquire a distributed lock
   * 尝试获取分布式锁
   */
  async #tryAcquireLock(key: string): Promise<boolean> {
    try {
      return await Cache.tryAcquireLock(key, this.#lockTtl);
    } catch (err) {
      logCron(this.name, "warn", `Failed to acquire distributed lock: ${errMessage(err)}`);
      return true; // Lock acquisition failed — allow execution (degrade gracefully)
      // 获取锁失败——允许执行（优雅降级）
    }
  }

  /**
   * Release a distributed lock
   * 释放分布式锁
   */
  async #releaseLock(key: string): Promise<void> {
    try {
      await Cache.delete(key);
    } catch {
      // Lock release failure is fine — TTL will expire it automatically
      // 释放锁失败无需处理——TTL 会自动让它过期
    }
  }

  /**
   * Startup run plus conditional entry into periodic scheduling
   * 启动时的首次执行，以及有条件地进入周期性调度
   */
  async #boot(): Promise<void> {
    if (this.#runOnInit) await this.#runOnce();
    if (this.#life === "idle") this.#scheduleNext();
  }

  /**
   * Whether the schedule has any future trigger (used by the registry for pre-start validation)
   * 调度是否存在未来的触发（供注册表在启动前校验）
   */
  hasFutureRun(): boolean {
    return this.#cron.next() !== null;
  }

  /**
   * Start scheduling; ignore if already started or destroyed.
   * A task with `start: false` stays registered but never starts.
   *
   * 开始调度；已启动或已销毁时忽略。
   * 设置了 `start: false` 的任务保持注册状态，但不会启动。
   */
  start(): void {
    if (this.#life !== "stopped") return;
    if (!this.#autoStart) return;
    this.#life = "idle";
    void this.#boot();
  }

  /**
   * Destroy the task: it can no longer be started, waits for any in-flight execution to finish, and vanishes from list()
   * 销毁任务：不能再启动，等待执行中的执行结束，并从 list() 中消失
   */
  async remove(): Promise<void> {
    this.#retire();
    await this.#active;
  }

  // ---- Management API ----
  // ---- 管理 API ----

  /**
   * Snapshot of the task's current state
   * 任务当前状态的快照
   */
  status(): CronTaskStatus {
    return {
      name: this.name,
      state: this.#life,
      paused: this.#paused,
      running: this.#active !== undefined,
      nextRun: this.#paused || this.#life !== "idle" ? null : this.#cron.next(),
      cronTime: this.#cron.expression,
    };
  }

  /**
   * Manually trigger one execution immediately; waits for it to finish. Safe to call from outside scheduling (no timer is required)
   * 手动立即触发一次执行；等待其结束。可在调度之外安全调用（无需定时器）
   */
  async trigger(): Promise<void> {
    if (this.#life === "destroyed") useException(`Cannot trigger destroyed job: ${this.name}`);
    await this.#runOnce();
  }

  /**
   * Pause scheduling: clears the current timer, keeps any in-flight execution running. No-op if never started or already paused
   * 暂停调度：清除当前定时器，执行中的执行继续运行。从未启动或已暂停时不做任何处理
   */
  pause(): void {
    if (this.#life === "destroyed") return;
    if (this.#life !== "idle") return;
    this.#paused = true;
    this.#clearTimer();
    this.#life = "paused";
  }

  /**
   * Resume scheduling after a pause; recomputes the next trigger. No-op if not currently paused
   * 暂停后恢复调度；重新计算下一次触发。当前未处于暂停状态时不做任何处理
   */
  resume(): void {
    if (this.#life === "destroyed" || this.#life !== "paused") return;
    this.#paused = false;
    this.#life = "idle";
    this.#scheduleNext();
  }
}

// 4. Service
// 4. 服务
/**
 * Cron service: collects @Job classes and manages all CronTask instances
 * Cron 服务：收集 @Job 类并管理所有 CronTask 实例
 */
export class CronService {
  /**
   * Task name → scheduling instance
   * 任务名 → 调度实例
   */
  readonly #tasks = new Map<string, CronTask>();

  /**
   * Build the service from a list of `@Job` classes; does not start automatically
   * 根据 `@Job` 类列表构建服务；不会自动启动
   */
  constructor(crons: JobClass[] = []) {
    for (const JobCtor of crons) this.#register(JobCtor);
  }

  /**
   * Validate the decorator and onTick, deduplicate, and pre-validate that the schedule has a future trigger
   * 校验装饰器与 onTick、去重，并预先校验调度是否存在未来的触发
   */
  #register(JobCtor: JobClass): void {
    const options = jobOptions.get(JobCtor);
    if (!options) useException(`${JobCtor.name} is missing @Job()`);
    if (typeof JobCtor.prototype.onTick !== "function") {
      useException(`${JobCtor.name} must implement onTick()`);
    }
    if (this.#tasks.has(JobCtor.name)) useException(`Duplicate job name: ${JobCtor.name}`);
    if (typeof options.cronTime !== "string" || options.cronTime.trim() === "") {
      useException(`Job "${JobCtor.name}" is missing cronTime`);
    }
    if (options.start !== undefined && typeof options.start !== "boolean") {
      useException(`Invalid start for job "${JobCtor.name}": expected a boolean`);
    }
    if (options.runOnInit !== undefined && typeof options.runOnInit !== "boolean") {
      useException(`Invalid runOnInit for job "${JobCtor.name}": expected a boolean`);
    }
    // Redis lock TTLs are set in whole seconds; sub-second or non-integer values are rejected or truncated, so require a positive integer here
    // Redis 锁的 TTL 以整秒为单位；不足一秒或非整数的值会被拒绝或截断，因此这里要求是正整数
    if (options.lockTtl !== undefined && !(Number.isInteger(options.lockTtl) && options.lockTtl > 0)) {
      useException(`Invalid lockTtl for job "${JobCtor.name}": ${options.lockTtl} (must be a positive integer, in seconds)`);
    }

    /**
     * Create a new instance for each tick and discard it after execution
     * 每次 tick 都创建新实例，执行后丢弃
     */
    const run = async () => {
      const instance = new JobCtor();
      await instance.onTick();
      if (typeof instance.onComplete === "function") await instance.onComplete();
    };

    let task: CronTask;
    try {
      task = new CronTask(JobCtor.name, options, run);
    } catch (err) {
      useException(`Invalid cron expression for job "${JobCtor.name}": ${errMessage(err)}`);
    }
    if (!task.hasFutureRun()) {
      useException(`The schedule of job "${JobCtor.name}" has no future trigger: ${options.cronTime}`);
    }
    this.#tasks.set(JobCtor.name, task);
  }

  /**
   * Start all tasks; the distributed lock ensures each trigger executes only once across instances
   * 启动所有任务；分布式锁保证同一次触发在各实例之间只执行一次
   */
  start(): void {
    for (const task of this.#tasks.values()) task.start();
  }

  /**
   * Destroy all tasks and clear the instances (called on shutdown)
   * 销毁所有任务并清空实例（关闭时调用）
   */
  async destroy(): Promise<void> {
    await Promise.all([...this.#tasks.values()].map((task) => task.remove()));
    this.#tasks.clear();
  }

  // ---- Management API ----
  // ---- 管理 API ----

  /**
   * List all registered jobs (destroyed ones excluded); each element is a CronTask instance — call .status() for the snapshot or chain .trigger/.pause/.resume/.remove directly
   * 列出所有已注册的任务（不含已销毁的）；每个元素都是 CronTask 实例——可调用 .status() 获取快照，或直接链式调用 .trigger/.pause/.resume/.remove
   */
  list(): CronTask[] {
    return [...this.#tasks.values()].filter((task) => task.status().state !== "destroyed");
  }

  /**
   * Get a job instance by name; throws if not found. Chain trigger/pause/resume/remove on the returned CronTask
   * 按名称获取任务实例；未找到时抛出异常。可在返回的 CronTask 上链式调用 trigger/pause/resume/remove
   */
  get(name: string): CronTask {
    const task = this.#tasks.get(name);
    if (!task) useException(`Cron job not found: ${name}`);
    return task;
  }

  /**
   * Check whether a job is registered (regardless of lifecycle state)
   * 检查任务是否已注册（无论处于何种生命周期状态）
   */
  has(name: string): boolean {
    return this.#tasks.has(name);
  }

  /**
   * Pause all jobs at once
   * 一次性暂停所有任务
   */
  pauseAll(): void {
    for (const task of this.#tasks.values()) task.pause();
  }

  /**
   * Resume all paused jobs at once
   * 一次性恢复所有已暂停的任务
   */
  resumeAll(): void {
    for (const task of this.#tasks.values()) task.resume();
  }

  /**
   * Register a new job at runtime. If the service has already started, the new job starts immediately (honouring `start`)
   * 在运行时注册新任务。如果服务已经启动，新任务会立即启动（遵循 `start`）
   */
  register(JobCtor: JobClass): CronTaskStatus {
    this.#register(JobCtor);
    const task = this.#tasks.get(JobCtor.name)!;
    task.start();
    return task.status();
  }
}

// 5. Process-level singleton
// 5. 进程级单例
/**
 * Global CronService set by the cron plugin
 * 由 cron 插件设置的全局 CronService
 */
let singleton: CronService | undefined;

/**
 * Internal: bind the service instance for the `Cron` facade; called once by `cron()` on register and unset on destroy
 * 内部使用：绑定服务实例供 `Cron` 门面使用；由 `cron()` 在注册时调用一次，并在销毁时解除绑定
 */
function __setCronService(service: CronService | undefined): void {
  singleton = service;
}

/**
 * Static facade of the cron service: `Cron.list()`, `Cron.trigger("Job")`, `Cron.register(NewJobClass)`. Forwards to the service created at startup.
 * Throws if `bootstrap()` has not been called or the app has not started yet.
 *
 * 定时任务服务的静态门面：`Cron.list()`、`Cron.trigger("Job")`、`Cron.register(NewJobClass)`。转发到启动时创建的服务。
 * 若尚未调用 `bootstrap()`，或应用还未启动，则抛出异常。
 *
 * @example
 * ```ts
 * import { Cron } from "@ofis/tsrpc";
 *
 * Cron.list();                                 // List all jobs
 * Cron.register(NewJobClass);                  // Register at runtime
 * Cron.pauseAll();                             // Pause all
 * Cron.resumeAll();                            // Resume all
 *
 * // Chained: get a single job then operate directly
 * const job = Cron.get("DailyCleanup");
 * job.status();                                // Status snapshot
 * await job.trigger();                         // Manual one-shot trigger
 * job.pause();                                 // Pause
 * job.resume();                                // Resume
 * await job.remove();                          // Destroy
 * ```
 */
export const Cron = new Proxy({} as CronService, {
  get(_target, property) {
    const service = getCronService();
    const value = (service as unknown as Record<string | symbol, unknown>)[property];
    return typeof value === "function" ? value.bind(service) : value;
  },
}) as CronService;

/**
 * The running CronService instance; throws when the app has not started yet
 * 正在运行的 CronService 实例；应用尚未启动时抛出异常
 */
function getCronService(): CronService {
  return singleton ?? useException("Cron service is not ready: access Cron after the app has started");
}

// eslint-disable-next-line @typescript-eslint/naming-convention
export { __setCronService };