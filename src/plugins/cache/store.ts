/**
 * Built-in stores: `file` writes to a temporary directory, `redis` goes through `@redis/client`
 * 内置存储：`file` 写入临时目录，`redis` 通过 `@redis/client` 访问
 */
export type CacheStoreKind = "file" | "redis";

/**
 * Unified read/write interface for cache stores; a custom implementation can be passed to `bootstrap({ cache: { store } })` (Session always uses the global default cache and does not accept a custom store).
 * The `file` / `redis` drivers serialize values as JSON, so a value must be serializable by `JSON.stringify` (`Map` / `Set` would lose their contents).
 *
 * 缓存存储的统一读写接口；自定义实现可通过 `bootstrap({ cache: { store } })` 传入（Session 始终使用全局默认缓存，不接受自定义存储）。
 * `file` / `redis` 驱动以 JSON 序列化值，因此值必须能被 `JSON.stringify` 序列化（`Map` / `Set` 会丢失其内容）。
 */
export interface CacheStore<V = unknown> {
  /**
   * Read an entry; return undefined if expired or absent
   * 读取条目；已过期或不存在时返回 undefined
   */
  get(key: string): Promise<V | undefined>;
  /**
   * Write an entry with TTL in seconds; a non-positive TTL (0, negative, NaN) means expired: do not write, and delete any existing entry
   * 写入条目，TTL 单位为秒；非正 TTL（0、负数、NaN）表示已过期：不要写入，并删除任何已存在的条目
   */
  set(key: string, value: V, ttl: number): Promise<void>;
  /**
   * Refresh an entry's TTL (seconds) without changing its value; do nothing if the entry does not exist
   * 刷新条目的 TTL（秒）而不改变其值；条目不存在时不做任何事
   */
  touch(key: string, ttl: number): Promise<void>;
  /**
   * Delete an entry and also release the distributed lock of the same name (lockKey is the key passed to `tryAcquireLock`)
   * 删除条目，并同时释放同名的分布式锁（lockKey 即传给 `tryAcquireLock` 的键）
   */
  delete(key: string): Promise<void>;
  /**
   * Try to acquire a distributed lock: true on success, false on failure; used for multi-node coordination
   * (redis uses the atomic SET NX operation, file uses atomic hard-link creation + mtime expiry). The lock shares the data's name but is stored separately; `delete(key)` releases both.
   *
   * 尝试获取分布式锁：成功返回 true，失败返回 false；用于多节点协调
   * （redis 使用原子的 SET NX 操作，file 使用原子的硬链接创建 + mtime 过期）。锁与数据同名但分开存储；`delete(key)` 会同时释放两者。
   */
  tryAcquireLock(key: string, ttl: number): Promise<boolean>;
  /**
   * Release resources held by the store (eviction timers, Redis connections, etc.); an unclosed Redis connection keeps the event loop alive
   * 释放存储持有的资源（驱逐定时器、Redis 连接等）；未关闭的 Redis 连接会让事件循环保持存活
   */
  close?(): Promise<void>;
}
