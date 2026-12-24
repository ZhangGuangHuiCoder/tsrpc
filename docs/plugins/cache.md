---
description: Key-value cache, drivers, options, usage, custom stores, caveats.
---

# Cache

- The cache is a key-value store with expiry; it backs Session and the cron distributed lock.
- A configured Redis URL selects Redis, otherwise the file store is used.
- `Cache` is the facade used by business code.

## Configuration

```ts
await bootstrap({ controllers }); // REDIS_URL present → redis; otherwise → file

// Explicit override:
await bootstrap({
  controllers,
  cache: {
    store: "file",  // "file" or "redis"; omitted → auto-selected from the Redis URL
    // redisUrl: process.env.REDIS_URL, // REDIS_URL is already read by default
  },
});
```

| Option     | Type                 | Default                                               | Behavior                                                               |
| ---------- | -------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `store`    | string \| CacheStore | `redis` when a Redis URL is present, otherwise `file` | `file` or `redis`; other values throw, or pass a custom implementation |
| `fileDir`  | string               | `cache` under the system temp dir                     | File store directory                                                   |
| `redisUrl` | string               | `process.env.REDIS_URL`                               | Required for redis; explicit value wins                                |

## Drivers

| Aspect      | `file`                                | `redis`                        |
| ----------- | ------------------------------------- | ------------------------------ |
| Deployment  | Single machine                        | Shared across machines         |
| Persistence | Local disk; may be cleared on restart | Decided by the Redis setup     |
| Best for    | Development, single machine           | Production, multiple instances |

- Value types must be JSON-serializable; `Date` becomes a string and `Map` / `Set` contents are lost.
- Without a Redis URL, the `file` driver is used, directory in the system temp dir; it may be wiped on restart, so set `fileDir` when data must survive.

## Usage

```ts
await Cache.set("user:1", { name: "alice" }, 60);
const user = await Cache.get<{ name: string }>("user:1");

Cache.file.get("key");  // built-in file driver
Cache.redis.get("key"); // built-in redis driver, URL from cache.redisUrl or REDIS_URL
```

- A custom store passed to `bootstrap({ cache: { store } })` is used as-is.
- Session always uses the global store; moving Session means changing that option.

## Custom Stores

- Implement `CacheStore` to plug in another backend.

```ts
interface CacheStore<V = unknown> {
  get(key: string): Promise<V | undefined>;
  set(key: string, value: V, ttl: number): Promise<void>;
  touch(key: string, ttl: number): Promise<void>;
  delete(key: string): Promise<void>;
  tryAcquireLock(key: string, ttl: number): Promise<boolean>;
  close?(): Promise<void>;
}
```

## Caveats

::: info Multiple machines

- Multiple machines require Redis; otherwise Session and cron locks are local only.

:::

- Values must be serializable by `JSON.stringify`.

## Next Steps

- [Session](../auth/session.md): per-user key-value storage
- [Cron Jobs](./cron.md): job classes and scheduling
