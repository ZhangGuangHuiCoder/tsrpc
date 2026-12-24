import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { CacheStore } from "./store";

/**
 * Maximum cache filename length; longer keys use a digest instead to avoid ENAMETOOLONG
 * 缓存文件名最大长度；更长的 key 改用摘要，避免 ENAMETOOLONG
 */
const MAX_KEY_NAME = 120;
/**
 * Suffix for in-progress temporary files; they should not be visible before rename
 * 进行中的临时文件后缀；rename 之前不应可见
 */
const TMP_SUFFIX = ".tmp";
/**
 * Expiry cleanup interval in milliseconds
 * 过期清理间隔（毫秒）
 */
const PRUNE_INTERVAL_MS = 30_000;

/**
 * On-disk cache: stores entries as JSON files with mtime as the expiry time; the directory is set by `bootstrap({ cache: { fileDir } })`
 * 磁盘缓存：以 JSON 文件存储条目，用 mtime 作为过期时间；目录由 `bootstrap({ cache: { fileDir } })` 指定
 */
export class FileCache<V = unknown> implements CacheStore<V> {
  /**
   * Directory holding cache files; recreated before a write if deleted externally at runtime
   * 存放缓存文件的目录；若运行时被外部删除，则在写入前重建
   */
  readonly #dir: string;
  /**
   * Timer for periodic pruning
   * 定期清理的定时器
   */
  readonly #timer: ReturnType<typeof setInterval>;

  constructor(dir: string) {
    this.#dir = dir;
    this.#timer = setInterval(() => this.#prune(), PRUNE_INTERVAL_MS);
    // Periodic pruning must not prevent the host process from exiting
    // 定期清理不得阻止宿主进程退出
    this.#timer.unref?.();
  }

  /**
   * Encode a key into a usable filename; long keys use a digest to stay within filesystem name limits
   * 把 key 编码为可用文件名；过长的 key 改用摘要，以满足文件系统名称长度限制
   */
  #fileName(key: string): string {
    const encoded = encodeURIComponent(key);
    return encoded.length > MAX_KEY_NAME ? createHash("sha256").update(key).digest("hex") : encoded;
  }

  /**
   * Get the JSON file path for a key
   * 获取某个 key 的 JSON 文件路径
   */
  #filePath(key: string): string {
    return join(this.#dir, `${this.#fileName(key)}.json`);
  }

  /**
   * Distributed lock file path (same directory as data files, distinguished by the `.lock-` prefix)
   * 分布式锁文件路径（与数据文件同目录，以 `.lock-` 前缀区分）
   */
  #lockPath(key: string): string {
    return join(this.#dir, `.lock-${this.#fileName(key)}`);
  }

  /**
   * Whether a file exists and has not expired (mtime is the expiry time)
   * 文件是否存在且未过期（mtime 即过期时间）
   */
  async #alive(path: string): Promise<boolean> {
    try {
      return Date.now() <= (await stat(path)).mtimeMs;
    } catch {
      return false;
    }
  }

  /**
   * Delete a file, ignoring a missing file
   * 删除文件，文件不存在时忽略
   */
  async #remove(path: string): Promise<void> {
    await unlink(path).catch(() => undefined);
  }

  /**
   * Delete cache files whose mtime has expired or that cannot be read
   * 删除 mtime 已过期或无法读取的缓存文件
   */
  async #prune(): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch {
      return; // Don't throw from the timer if the cache directory was removed externally
      // 缓存目录被外部删除时不要从定时器抛出异常
    }
    for (const name of names) {
      if (name.endsWith(TMP_SUFFIX)) continue; // Skip temporary files
      // 跳过临时文件
      const fp = join(this.#dir, name);
      if (!(await this.#alive(fp))) await this.#remove(fp);
    }
  }

  /**
   * Read the value and its expiry from the same file, even during an atomic replacement.
   * 从同一个文件读取值及其过期时间，即使在原子替换过程中也是如此。
   */
  async get(key: string): Promise<V | undefined> {
    try {
      const file = await open(this.#filePath(key), "r");
      try {
        if (Date.now() > (await file.stat()).mtimeMs) return undefined;
        return JSON.parse(await file.readFile("utf8")) as V;
      } finally {
        await file.close();
      }
    } catch {
      return undefined;
    }
  }

  /**
   * Serialize and write an entry, using mtime as the expiry time. Write a temporary file with its mtime set first, then atomically rename it into place,
   * so concurrent get / prune calls cannot see the target path before the expiry time is set. The value must be JSON-serializable.
   *
   * 序列化并写入条目，以 mtime 作为过期时间。先写入一个已设置 mtime 的临时文件，再原子地 rename 到目标位置，
   * 这样并发的 get / prune 调用就不会在过期时间写入之前看到目标路径。值必须可被 JSON 序列化。
   */
  async set(key: string, value: V, ttl: number): Promise<void> {
    // Writing a value whose TTL is already expired equals a delete (consistent with the Redis driver; EX 0 is an error in Redis)
    // 写入 TTL 已过期的值等同于删除（与 Redis 驱动保持一致；Redis 中 EX 0 是错误）
    if (!(ttl > 0)) return this.delete(key);
    await mkdir(this.#dir, { recursive: true });
    const fp = this.#filePath(key);
    const tmp = `${fp}.${randomUUID()}${TMP_SUFFIX}`;
    const expiresAt = Date.now() / 1000 + ttl;
    try {
      await writeFile(tmp, JSON.stringify(value));
      await utimes(tmp, expiresAt, expiresAt);
      await rename(tmp, fp);
    } catch (error) {
      await this.#remove(tmp);
      throw error;
    }
  }

  /**
   * Update mtime to the new expiry time without changing the value; ignore a missing file
   * 把 mtime 更新为新的过期时间，不改变值；文件不存在时忽略
   */
  async touch(key: string, ttl: number): Promise<void> {
    const expiresAt = Date.now() / 1000 + ttl;
    try {
      await utimes(this.#filePath(key), expiresAt, expiresAt);
    } catch {
      /* ignore */
      /* 忽略 */
    }
  }

  /**
   * Delete the corresponding cache file and release the distributed lock file of the same name; ignore missing files
   * 删除对应的缓存文件，并释放同名的分布式锁文件；文件不存在时忽略
   */
  async delete(key: string): Promise<void> {
    await this.#remove(this.#filePath(key));
    await this.#remove(this.#lockPath(key));
  }

  /**
   * Try to acquire a distributed lock: first write a temporary file with its expiry time, then hard-link it to the lock file; link is atomic and fails if the target exists,
   * so there is no window where the lock is visible before its expiry time is written and it is mistaken for expired. An expired lock is deleted and retried once.
   *
   * 尝试获取分布式锁：先写入一个带过期时间的临时文件，再硬链接到锁文件；link 是原子操作，且目标已存在时会失败，
   * 因此不会出现锁在过期时间写入之前就可见、被误判为已过期的窗口。已过期的锁会被删除并重试一次。
   */
  async tryAcquireLock(key: string, ttl: number): Promise<boolean> {
    await mkdir(this.#dir, { recursive: true });
    const lockFile = this.#lockPath(key);
    if (await this.#alive(lockFile)) return false; // Skip the remaining file ops when the lock is held — session writes will retry
    // 锁被持有时跳过其余文件操作 —— session 写入会重试
    const tmp = `${lockFile}.${randomUUID()}${TMP_SUFFIX}`;
    const expiresAt = Date.now() / 1000 + ttl;
    await writeFile(tmp, "");
    try {
      await utimes(tmp, expiresAt, expiresAt);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await link(tmp, lockFile);
          return true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST") return false;
        }
        if (await this.#alive(lockFile)) return false;
        await this.#remove(lockFile);
      }
      return false;
    } finally {
      await this.#remove(tmp);
    }
  }

  /**
   * Stop periodic eviction so the process can exit
   * 停止定期驱逐，让进程得以退出
   */
  async close(): Promise<void> {
    clearInterval(this.#timer);
  }
}
