/**
 * Cache plugin: a unified interface over file / redis drivers; the driver is chosen by `bootstrap({ cache: { store } })` (redis when a Redis URL is configured, otherwise file)
 * 缓存插件：为 file / redis 驱动提供统一接口；驱动由 `bootstrap({ cache: { store } })` 选择（配置了 Redis URL 时用 redis，否则用 file）
 */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { useException } from "../../shared";
import { FileCache } from "./file";
import { RedisCache } from "./redis";
import type { CacheStore, CacheStoreKind } from "./store";

export type { CacheStore, CacheStoreKind } from "./store";

/**
 * Cache configuration (`bootstrap({ cache })`): driver and connection details vary by deployment environment, usually read from environment variables by the application
 * 缓存配置（`bootstrap({ cache })`）：驱动与连接信息随部署环境而异，通常由应用从环境变量读取
 */
export type CacheOptions = {
  /**
   * Global driver: `file` / `redis`; when omitted, `redis` is used if a Redis URL is available (`redisUrl` here or `REDIS_URL` in the environment), otherwise `file`. An invalid value throws. A custom `CacheStore` implementation can be passed directly
   * 全局驱动：`file` / `redis`；省略时若存在 Redis URL（此处的 `redisUrl` 或环境变量 `REDIS_URL`）则使用 `redis`，否则使用 `file`。取值非法则抛出异常。也可直接传入自定义的 `CacheStore` 实现
   */
  store?: CacheStoreKind | (string & {}) | CacheStore;
  /**
   * Redis connection URL, e.g. `redis://127.0.0.1:6379`; defaults to `process.env.REDIS_URL`. Required when using the redis driver
   * Redis 连接 URL，例如 `redis://127.0.0.1:6379`；默认取 `process.env.REDIS_URL`。使用 redis 驱动时必须有值
   */
  redisUrl?: string;
  /**
   * Storage directory for the file driver; defaults to `tmpdir()/cache`
   * file 驱动的存储目录；默认为 `tmpdir()/cache`
   */
  fileDir?: string;
};

/**
 * Configuration given by `bootstrap`; reset on every bootstrap
 * `bootstrap` 传入的配置；每次 bootstrap 都会重置
 */
let options: CacheOptions = {};

/**
 * Opened built-in stores (one per driver), each closed by `closeCache()`
 * 已打开的内置存储（每个驱动一个），统一由 `closeCache()` 关闭
 */
const opened = new Map<string, CacheStore>();

/**
 * Set cache configuration: called by `bootstrap({ cache })`; omitted (or empty) values use defaults; stores opened under the previous configuration are closed as well
 * 设置缓存配置：由 `bootstrap({ cache })` 调用；省略（或为空）的取值使用默认值；此前配置下打开的存储也会一并关闭
 */
export function configureCache(next: CacheOptions = {}): void {
  options = next;
  void closeCache();
}

/**
 * Effective Redis URL: an explicit `cache.redisUrl` wins over `REDIS_URL`
 * 生效的 Redis URL：显式配置的 `cache.redisUrl` 优先于环境变量 `REDIS_URL`
 */
function resolveRedisUrl(): string | undefined {
  return options.redisUrl || process.env.REDIS_URL || undefined;
}

/**
 * Get a cache store (internal): with no argument, use the global store selected by `bootstrap({ cache: { store } })` (redis when a Redis URL is configured, otherwise file); pass `file` / `redis` for a specific built-in singleton (unaffected by that config); pass a `CacheStore` to use it as-is.
 * Built-in stores are opened on first use. Applications use the `Cache` facade instead.
 *
 * 获取缓存存储（内部）：不传参数时使用 `bootstrap({ cache: { store } })` 选定的全局存储（配置了 Redis URL 时用 redis，否则用 file）；传入 `file` / `redis` 使用指定的内置单例（不受该配置影响）；传入 `CacheStore` 则直接使用它。
 * 内置存储在首次使用时打开。业务代码请使用 `Cache` 门面。
 *
 * @example
 * ```ts
 * Cache.get('key');       // The store selected by bootstrap({ cache: { store } })
 * Cache.file.get('key');  // The file driver
 * Cache.redis.get('key'); // The redis driver; uses cache.redisUrl or REDIS_URL
 * ```
 */
export function useCache<V = unknown>(store?: CacheStoreKind | CacheStore<V>): CacheStore<V> {
  if (typeof store === "object") return store;
  const configured = store ?? options.store ?? (resolveRedisUrl() ? "redis" : "file");
  if (typeof configured === "object") return configured as CacheStore<V>;
  const kind = configured;
  let hit = opened.get(kind);
  if (!hit) {
    if (kind === "file") hit = new FileCache(options.fileDir || join(tmpdir(), "cache"));
    else if (kind === "redis") hit = new RedisCache(resolveRedisUrl() || useException("redisUrl is required when using the redis cache; set bootstrap({ cache: { redisUrl } }) or the REDIS_URL environment variable"));
    else useException(`Invalid cache store: ${kind}`);
    opened.set(kind, hit);
  }
  return hit as CacheStore<V>;
}

/**
 * Static facade of the cache: the global store's methods plus the built-in drivers (`Cache.file`, `Cache.redis`); it forwards to the store selected by `bootstrap({ cache })`
 * 缓存的静态门面：全局存储的方法，以及内置驱动（`Cache.file`、`Cache.redis`）；转发到 `bootstrap({ cache })` 选定的存储
 */
export type CacheFacade = {
  /** Read an entry; return undefined if expired or absent. The value type can be given explicitly: `Cache.get<User>("u1")`
   * 读取条目；已过期或不存在时返回 undefined。可显式指定值类型：`Cache.get<User>("u1")`
   */
  get<V = any>(key: string): Promise<V | undefined>;
  /** Write an entry with TTL in seconds
   * 写入条目，TTL 单位为秒
   */
  set<V = any>(key: string, value: V, ttl: number): Promise<void>;
  /** Refresh an entry's TTL (seconds) without changing its value
   * 刷新条目的 TTL（秒）而不改变其值
   */
  touch(key: string, ttl: number): Promise<void>;
  /** Delete an entry (and the distributed lock of the same name)
   * 删除条目（以及同名的分布式锁）
   */
  delete(key: string): Promise<void>;
  /** Try to acquire a distributed lock: true on success, false on failure
   * 尝试获取分布式锁：成功返回 true，失败返回 false
   */
  tryAcquireLock(key: string, ttl: number): Promise<boolean>;
  /** Release resources held by the store
   * 释放存储持有的资源
   */
  close?(): Promise<void>;
  /** The file driver; independent of `bootstrap({ cache })`
   * file 驱动；不受 `bootstrap({ cache })` 影响
   */
  readonly file: CacheStore;
  /** The redis driver; uses `bootstrap({ cache: { redisUrl } })` or `REDIS_URL`
   * redis 驱动；使用 `bootstrap({ cache: { redisUrl } })` 或 `REDIS_URL`
   */
  readonly redis: CacheStore;
};

/**
 * Static facade for the global cache store: `Cache.get("key")`. Forwards to the store selected by `bootstrap({ cache })` (redis when a Redis URL is configured, otherwise file).
 * 全局缓存存储的静态门面：`Cache.get("key")`，转发到 `bootstrap({ cache })` 选定的存储（配置了 Redis URL 时用 redis，否则用 file）
 */
export const Cache = new Proxy({} as CacheFacade, {
  get(_target, property) {
    if (property === "file") return useCache("file");
    if (property === "redis") return useCache("redis");
    const store = useCache();
    const value = (store as unknown as Record<string | symbol, unknown>)[property];
    return typeof value === "function" ? value.bind(store) : value;
  },
}) as CacheFacade;

/**
 * Close all opened built-in stores (eviction timers, Redis connections; an unclosed Redis connection keeps the event loop alive); a later `Cache` call reopens them.
 * Called on shutdown; a failure closing one store does not affect the others.
 *
 * 关闭所有已打开的内置存储（驱逐定时器、Redis 连接；未关闭的 Redis 连接会让事件循环保持存活）；之后再次使用 `Cache` 会重新打开。
 * 在关闭流程中调用；某个存储关闭失败不会影响其他存储。
 */
export async function closeCache(): Promise<void> {
  const stores = [...opened.values()];
  opened.clear();
  await Promise.allSettled(stores.map((store) => store.close?.()));
}
