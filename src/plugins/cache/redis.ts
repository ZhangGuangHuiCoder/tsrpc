import { createClient, type RedisClientType } from "@redis/client";

import { REDIS_KEY_PREFIX } from "../../shared/constants";
import type { CacheStore } from "./store";

/**
 * When sharing Redis with other apps, only this prefix is touched; clear never calls FLUSHDB
 * 与其他应用共用 Redis 时，只会操作此前缀下的键；clear 从不调用 FLUSHDB
 */
const KEY_PREFIX = REDIS_KEY_PREFIX;

/**
 * Maximum time (ms) to wait for the Redis connection to be ready; throws on timeout to avoid hanging callers (Session, cron locks) indefinitely
 * 等待 Redis 连接就绪的最长时间（毫秒）；超时即抛出异常，避免调用方（Session、cron 锁）无限期挂起
 */
const CONNECT_TIMEOUT_MS = 5000;

/**
 * Redis cache: TTL is handled by Redis expiry
 * Redis 缓存：TTL 由 Redis 的过期机制处理
 */
export class RedisCache<V = unknown> implements CacheStore<V> {
  /**
   * node-redis client
   * node-redis 客户端
   */
  readonly #client: RedisClientType;
  /**
   * In-flight connect; cleared after failure or timeout so the next operation retries
   * 进行中的连接；失败或超时后清空，以便下次操作重新尝试
   */
  #connecting: Promise<void> | undefined;

  /**
   * Create the client and start connecting
   * 创建客户端并开始连接
   */
  constructor(url: string) {
    this.#client = createClient({ url });
    // Unhandled connection-layer 'error' events would crash the process; command failures still surface as rejected promises
    // 未处理的连接层 'error' 事件会导致进程崩溃；命令失败仍以 rejected promise 的形式暴露
    this.#client.on("error", () => undefined);
    // Warm up the connection; don't throw on failure (won't become unhandledRejection when no one awaits), retry on first operation
    // 预热连接；失败时不抛出（无人 await 时不会成为 unhandledRejection），首次操作时重试
    void this.#ensure().catch(() => undefined);
  }

  /**
   * Add the `ice:` prefix, consistent with the match scope of SCAN / clear
   * 加上 `ice:` 前缀，与 SCAN / clear 的匹配范围保持一致
   */
  #key(key: string): string {
    return `${KEY_PREFIX}${key}`;
  }

  /**
   * Wait until the connection is ready; an initial connection failure does not permanently break the cache (the next operation reconnects); if it cannot connect, throw after at most `CONNECT_TIMEOUT_MS` instead of hanging forever
   * 等待连接就绪；首次连接失败不会永久破坏缓存（下次操作会重新连接）；若始终连不上，则最多等待 `CONNECT_TIMEOUT_MS` 后抛出异常，而不是无限挂起
   */
  async #ensure(): Promise<void> {
    if (this.#client.isReady) return;
    this.#connecting ??= this.#client.connect().then(
      () => undefined,
      (err: unknown) => {
        this.#connecting = undefined;
        throw err;
      },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.#connecting,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Redis connection timed out after ${CONNECT_TIMEOUT_MS}ms`)), CONNECT_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Close the connection; a Redis connection keeps the event loop alive, so call this before exit
   * 关闭连接；Redis 连接会让事件循环保持存活，因此退出前应调用它
   */
  async close(): Promise<void> {
    await this.#connecting?.catch(() => undefined);
    await this.#client.quit().catch(() => this.#client.disconnect());
  }

  /**
   * Read an entry; undefined if the key is absent or deserialization fails
   * 读取条目；键不存在或反序列化失败时返回 undefined
   */
  async get(key: string): Promise<V | undefined> {
    await this.#ensure();
    const raw = await this.#client.get(this.#key(key));
    if (raw == null) return undefined;
    try {
      return JSON.parse(raw) as V;
    } catch {
      return undefined;
    }
  }

  /**
   * Write JSON; ttl is in seconds and EX is set to whole seconds
   * 写入 JSON；ttl 单位为秒，EX 取整秒
   */
  async set(key: string, value: V, ttl: number): Promise<void> {
    // Writing an already-expired entry equals a delete; Redis treats `EX 0` as an error
    // 写入已过期的条目等同于删除；Redis 将 `EX 0` 视为错误
    if (!(ttl > 0)) return this.delete(key);
    await this.#ensure();
    await this.#client.set(this.#key(key), JSON.stringify(value), {
      expiration: { type: "EX", value: Math.ceil(ttl) },
    });
  }

  /**
   * Refresh TTL without changing the value; EXPIRE has no effect if the key is absent
   * 刷新 TTL 而不改变值；键不存在时 EXPIRE 不生效
   */
  async touch(key: string, ttl: number): Promise<void> {
    await this.#ensure();
    await this.#client.expire(this.#key(key), Math.ceil(ttl));
  }

  /**
   * Lock key: stored separately from the data of the same name so they do not overwrite each other
   * 锁键：与同名的数据分开存储，避免互相覆盖
   */
  #lockKey(key: string): string {
    return `${KEY_PREFIX}lock:${key}`;
  }

  /**
   * Delete an entry and also release the distributed lock of the same name
   * 删除条目，并同时释放同名的分布式锁
   */
  async delete(key: string): Promise<void> {
    await this.#ensure();
    await this.#client.del([this.#key(key), this.#lockKey(key)]);
  }

  /**
   * Try to acquire a distributed lock: the atomic SET key value EX ttl NX operation (using the v6 structured options)
   * 尝试获取分布式锁：使用原子的 SET key value EX ttl NX 操作（采用 v6 的结构化选项）
   */
  async tryAcquireLock(key: string, ttl: number): Promise<boolean> {
    await this.#ensure();
    return (
      (await this.#client.set(this.#lockKey(key), `${Date.now()}`, {
        expiration: { type: "EX", value: ttl },
        condition: "NX",
      })) !== null
    );
  }
}
