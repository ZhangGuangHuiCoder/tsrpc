---
description: 按用户隔离的键值存储、方法、TTL、身份来源、多机部署、约束。
---

# Session

- `ctx.session` 始终可用。
- 数据保存在 `bootstrap({ cache })` 配置的缓存中，按当前用户隔离。

## 使用

```ts
@Query()
async profile() {
  if (!Ctx.claims?.sub) useException("Login required", { status: 401 });

  await Ctx.session.set("theme", "dark");
  return {
    sub: Ctx.claims.sub,
    theme: await Ctx.session.get("theme"),
    all: await Ctx.session.toJSON(),
  };
}
```

| 方法              | 行为                         |
| ----------------- | ---------------------------- |
| `get(key)`        | 读取，不存在返回 `undefined` |
| `set(key, value)` | 写入并刷新 TTL               |
| `touch(ttl?)`     | 刷新 TTL，不改变数据         |
| `has(key)`        | 是否存在                     |
| `delete(key)`     | 删除，返回是否删除成功       |
| `toJSON()`        | 读取全部                     |
| `clear()`         | 清空当前用户的 Session       |

```ts
@Query()
async sessionMethods() {
  const s = Ctx.session;

  await s.set("theme", "dark");            // 写入并刷新 TTL
  const theme = await s.get("theme");      // "dark"
  const exists = await s.has("theme");     // true

  await s.touch();                         // 按 JWT 有效期刷新 TTL
  await s.touch(3600);                     // 刷新 TTL 为 3600 秒

  const all = await s.toJSON();            // { theme: "dark" }
  const removed = await s.delete("theme"); // true
  await s.clear();                         // 清空当前用户的 Session

  return { theme, exists, all, removed };
}
```

## 行为

- TTL 与 JWT 有效期一致。
- `sliding` > 0（见 [JWT](./jwt.md)）时，每次读取都会刷新 TTL；`0` 表示关闭。
- `touch(ttl?)` 不改变数据即可刷新 TTL，`sliding = 0` 时同样生效；省略 `ttl` 时使用 JWT 有效期。
- 同一用户并发写入可能返回 503，稍后重试即可。
- 保留键 `__proto__`、`constructor`、`prototype` 不可用。
- 身份只由当前请求已验证的 token 决定。

## 身份来源

- Session 归属由已验证的 token 决定，修改 `ctx.claims` 不会切换用户。
- 请求携带的 token 变化时，Session 归属随之变化。
- 未登录或 token 无效时，读写 Session 会返回 401。

## 多机部署

- 未配置 Redis URL 时使用 `file` 缓存，只在本机生效，多实例之间不共享。
- 设置 `REDIS_URL` 后自动切换到 Redis。
- 也可显式指定驱动（如下）。

```ts
await bootstrap({
  controllers,
  cache: { store: "redis", redisUrl: process.env.REDIS_URL }, // 显式写法；省略 cache 时 REDIS_URL 已自动生效
  jwt: { secret: process.env.JWT_SECRET },
});
```

## 约束

::: info 全局缓存

- Session 始终使用全局缓存，不接受自定义 store。
- 要迁移 Session，只能修改 `bootstrap({ cache })`。

:::

- 遇到 503 `Session is busy` 时稍后重试，不要立即重放写操作。
- 不要通过修改 `claims` 切换用户，应发送目标用户的 token。

## 下一步

- [JWT](./jwt.md)：HS256 选项与滑动续期
- [缓存组件](../plugins/cache.md)：缓存驱动与配置
