---
description: "按用户隔离的键值存储：用法、TTL、并发与多机部署。"
---

# Session

`ctx.session` 始终可用，数据保存在 `bootstrap({ cache })` 配置的缓存中，按当前用户隔离。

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

| 方法 | 说明 |
| --- | --- |
| `get(key)` | 读取，不存在返回 `undefined` |
| `set(key, value)` | 写入并刷新 TTL |
| `has(key)` | 是否存在 |
| `delete(key)` | 删除，返回是否删除成功 |
| `toJSON()` | 读取全部 |
| `clear()` | 清空当前用户的 Session |

## 行为

| 项 | 说明 |
| --- | --- |
| TTL | 与 JWT 有效期一致 |
| 并发写 | 同一用户并发写入可能返回 503，稍后重试即可 |
| 保留键 | `__proto__`、`constructor`、`prototype` 不可用 |
| 身份 | 只由当前请求已验证的 token 决定 |

## 身份来源

- Session 归属由已验证的 token 决定，修改 `ctx.claims` 不会切换用户。
- 请求携带的 token 变化时，Session 归属随之变化。
- 未登录或 token 无效时，读写 Session 会返回 401。

## 多机部署

未配置 Redis URL 时使用 `file` 缓存，只在本机生效，多实例之间不共享。设置 `REDIS_URL` 后会自动切换到 Redis；也可显式指定驱动：

```ts
await bootstrap({
  controllers,
  cache: { store: "redis", redisUrl: process.env.REDIS_URL }, // 显式写法；省略 cache 时 REDIS_URL 已自动生效
  jwt: { secret: process.env.JWT_SECRET },
});
```

## 注意事项

::: tip
Session 始终使用全局缓存，不接受自定义 store；要迁移 Session，只能修改 `bootstrap({ cache })`。
:::

- 遇到 503 `Session is busy` 时稍后重试，不要立即重放写操作。
- 不要通过修改 `claims` 切换用户，应发送目标用户的 token。

## 下一步

- [JWT](./jwt.md)
- [缓存组件](../plugins/cache.md)
