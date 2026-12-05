---
description: "带过期时间的键值缓存，底层可选文件或 Redis。"
---

# 缓存

带过期时间的键值缓存，同时支撑 Session 与 cron 分布式锁。通常无需显式选择驱动：配置了 Redis URL 就使用 Redis，否则使用文件缓存；业务代码通过 `Cache` 门面访问。

## 配置

```ts
await bootstrap({ controllers }); // REDIS_URL 存在 → redis；否则 → file

// 显式覆盖默认选择：
await bootstrap({
  controllers,
  cache: {
    store: "file",  // "file" 或 "redis"；省略时按 Redis URL 自动选择
    // redisUrl: process.env.REDIS_URL, // 默认已读取 REDIS_URL
  },
});
```

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `store` | string \| CacheStore | 有 Redis URL 时为 `redis`，否则 `file` | `file` 或 `redis`；其他值抛错，也可直接传自定义实现 |
| `fileDir` | string | 系统临时目录下的 `cache` | file 驱动的存储目录 |
| `redisUrl` | string | `process.env.REDIS_URL` | 使用 redis 时必须有值；显式配置优先 |

## 驱动对比
| 维度 | `file` | `redis` |
| --- | --- | --- |
| 部署 | 单机 | 多机共享 |
| 持久化 | 依赖本机磁盘，重启可能被清理 | 由 Redis 配置决定 |
| 适用 | 开发、单机 | 生产、多实例 |

值必须是可 JSON 序列化的数据：`Date` 会变成字符串，`Map` / `Set` 的内容会丢失。未配置 Redis URL 时使用 `file` 驱动，目录位于系统临时目录，重启后可能被清理；需要持久化时设置 `fileDir`。

## 使用

```ts
await Cache.set("user:1", { name: "alice" }, 60);
const user = await Cache.get<{ name: string }>("user:1");

Cache.file.get("key");  // 内置 file 驱动
Cache.redis.get("key"); // 内置 redis 驱动，URL 来自 cache.redisUrl 或 REDIS_URL
```

自定义存储通过 `bootstrap({ cache: { store } })` 传入后原样使用。Session 始终使用全局存储，要迁移 Session 只能修改该配置。

## 自定义存储

实现 `CacheStore` 即可接入其他后端：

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

## 注意事项

::: tip
多机部署必须使用 Redis，否则 Session 与 cron 锁只在单机生效。
:::

- 缓存值必须可被 `JSON.stringify` 序列化。

## 下一步

- [Session](../auth/session.md)
- [定时任务](./cron.md)
