---
description: "HS256 密钥、有效期、滑动续期与客户端 token 存储。"
---

# JWT

仅支持 HS256。通过 `bootstrap({ jwt })` 配置，无需单独初始化。

## 配置

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `secret` | `string` | 每个进程随机 32 字节 | 签名密钥，重启后随机值会变化 |
| `expiresIn` | `string` | `7d` | 有效期，支持 `ms` / `s` / `m` / `h` / `d` / `w` |
| `sliding` | `boolean` | `true` | 剩余有效期低于 60% 时自动续期 |

```ts
await bootstrap({
  controllers,
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: "7d",
    sliding: true,
  },
});
```

## 行为

- `sign(claims)` 要求 `sub` 非空，并写入 `iat` / `exp`。
- `verify()` 校验签名与过期时间；缺少 `sub` 返回 401。
- `sign()` 通过 `Set-Authorization: Bearer <token>` 响应头下发 token。
- 开启滑动续期后，剩余有效期不足 60% 时会自动续期，并通过响应头下发新 token。
- 密钥短于 32 字节时输出警告。

::: warning
不配置 `secret` 时，每次重启都会使所有 token 失效，多实例之间也无法互相验签。生产环境请从环境变量注入长随机值，并在所有实例间共享。
:::

## 验证

```ts
await Ctx.sign({ sub: "user-1", role: "admin" });
```

1. 响应头包含 `Set-Authorization: Bearer ...`。
2. 后续请求会自动携带 `Authorization` 头。
3. 受保护过程能读到 `ctx.claims.sub`。
4. 改动 token 中任意一个字符后，受保护过程返回 401。

## 注意事项

- 登录接口返回 200 不代表后续请求已带 token，客户端需先保存响应头。
- 多实例部署时，除共享 `secret` 外，Session 还需共享缓存（见 [Session](./session.md)）。

## 下一步

- [Session](./session.md)
- [缓存组件](../plugins/cache.md)
