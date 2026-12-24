---
description: HS256 密钥、选项、滑动续期、token 验证、约束。
---

# JWT

- HS256 是唯一支持的算法。
- `bootstrap({ jwt })` 是配置入口，无需单独初始化。

## 配置

| 选项        | 类型      | 默认值               | 行为                                            |
| ----------- | --------- | -------------------- | ----------------------------------------------- |
| `secret`    | `string`  | 每个进程随机 32 字节 | 签名密钥，重启后随机值会变化                    |
| `expiresIn` | `string`  | `7d`                 | 有效期，支持 `ms` / `s` / `m` / `h` / `d` / `w` |
| `sliding`   | `number`  | `0.6`                | 剩余占比低于该值时续期，`0` 关闭               |

```ts
await bootstrap({
  controllers,
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: "7d",
    sliding: 0.6,
  },
});
```

## 行为

- `sign(claims)` 要求 `sub` 非空，并写入 `iat` / `exp`。
- `verify()` 校验签名与过期时间；缺少 `sub` 返回 401。
- `sign()` 通过 `Set-Authorization: Bearer <token>` 响应头下发 token。
- `sliding` > 0 时，剩余有效期占比低于该值（默认 `0.6`）即自动续期，并通过响应头下发新 token；`0` 表示关闭。
- `sliding` > 0 时，Session 每次读取都会刷新 TTL，不按占比阈值判断（见 [Session](./session.md)）。
- 密钥短于 32 字节时输出警告。

- **警告：显式配置 secret**

- 不配置 `secret` 时，每次重启都会使所有 token 失效，多实例之间也无法互相验签。
- 应对措施：从环境变量注入长随机值，并在所有实例间共享。

## 验证

```ts
await Ctx.sign({ sub: "user-1", role: "admin" });
```

1. 响应头包含 `Set-Authorization: Bearer ...`。
2. 后续请求会自动携带 `Authorization` 头。
3. 受保护过程能读到 `ctx.claims.sub`。
4. 改动 token 中任意一个字符后，受保护过程返回 401。

## 约束

- 登录接口返回 200 不代表后续请求已带 token，客户端需先保存响应头。
- 多实例部署时，除共享 `secret` 外，Session 还需共享缓存（见 [Session](./session.md)）。

## 下一步

- [Session](./session.md)：按用户隔离的键值存储
- [缓存组件](../plugins/cache.md)：缓存驱动与配置
