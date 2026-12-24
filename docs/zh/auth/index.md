---
description: 认证行为、判空责任、登录、守卫、授权。
---

# 概览

- 认证从 `authorization` 请求头解析身份；无效或过期的 token 会使 `ctx.claims` 保持 `undefined`。
- 服务端守卫是受保护过程的唯一依据。

## 认证行为

| 请求头                        | 身份与 claims                                               |
| ----------------------------- | ----------------------------------------------------------- |
| 无 `authorization` 头，或为空 | 不做身份识别；公开过程正常执行，`ctx.claims` 为 `undefined` |
| 有头但无效 / 过期             | 不做身份识别，请求继续，`ctx.claims` 为 `undefined`         |
| 有头且有效                    | `ctx.claims` 为该 token 的载荷，Session 归属随之确定        |

- `ctx.session`、`ctx.sign`、`ctx.clear` 始终可用。
- 开启滑动续期后，临近过期的 token 会自动续期。

- **危险：受保护的过程**

- 必须自行判断 `ctx.claims` 并抛出 401。
- 不要假设“token 无效时请求会被拒绝”。

## 登录

```ts
@Mutation()
async login() {
  await Ctx.sign({ sub: "user-1", role: "admin" });
  return { ok: true };
}
```

- `sign()` 写入 `Set-Authorization: Bearer <token>`，同时写入当前请求头。
- 签发请求本身不会回填 `claims`。

## 守卫

```ts
import { Ctx, useException, type Middleware } from "@ofis/tsrpc";

export const requireLogin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  return next();
};

export const requireAdmin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  if (ctx.claims.role !== "admin") useException("Forbidden", { status: 403 });
  return next();
};
```

- `@Middleware(...)` 挂在过程或控制器上；`bootstrap({ middlewares })` 注册全局守卫。

| 请求头           | 公开过程 | 受保护过程 |
| ---------------- | -------- | ---------- |
| 无               | 200      | 401        |
| `Bearer garbage` | 200      | 401        |
| 有效 Bearer      | 200      | 200        |

## 与授权的关系

- `ctx.claims` 只表示“身份已验证”，不负责数据权限。
- [RBAC](../plugins/rbac.md) 基于已验证的身份解析租户与数据范围。

## 约束

- 不要在客户端假设“无 token 会被拒绝”，服务端守卫才是唯一依据。
- 登录后立即读取 `claims` 会得到 `undefined`，token 从下一次请求生效。
- 需要以其他用户身份操作时，发送该用户的 token，不要修改 `ctx.claims.sub`。

## 下一步

- [JWT](./jwt.md)：HS256 选项与滑动续期
- [Session](./session.md)：按用户隔离的键值存储
- [RBAC 权限](../plugins/rbac.md)：租户与数据范围
