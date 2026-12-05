---
description: "认证行为、业务需要承担的判空责任，以及守卫写法。"
---

# 认证

身份识别自动完成：请求带有有效 token 时，`ctx.claims` 就是该 token 的载荷；没有 token 或 token 无效时，`ctx.claims` 为 `undefined`，请求照常执行。框架不会替你拒绝任何请求。

## 认证行为

| 请求 | 行为 |
| --- | --- |
| 无 `authorization` 头，或为空 | 不做身份识别；公开过程正常执行，`ctx.claims` 为 `undefined` |
| 有头但无效 / 过期 | 不做身份识别，请求继续，`ctx.claims` 为 `undefined` |
| 有头且有效 | `ctx.claims` 为该 token 的载荷，Session 归属随之确定 |

`ctx.session`、`ctx.sign`、`ctx.clear` 始终可用；开启滑动续期时，临近过期的 token 会自动续期。

::: danger
受保护的过程必须自行判断 `ctx.claims` 并抛出 401。不要假设“token 无效时请求会被拒绝”。
:::

## 登录

```ts
@Mutation()
async login() {
  await Ctx.sign({ sub: "user-1", role: "admin" });
  return { ok: true };
}
```

`sign()` 写入 `Set-Authorization: Bearer <token>`，同时写入当前请求头；签发请求本身不会回填 `claims`。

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

用 `@Middleware(...)` 挂在过程或控制器上；全局守卫通过 `bootstrap({ middlewares })` 注册。

| 请求头 | 公开过程 | 受保护过程 |
| --- | --- | --- |
| 无 | 200 | 401 |
| `Bearer garbage` | 200 | 401 |
| 有效 Bearer | 200 | 200 |

## 与授权的关系

`ctx.claims` 只表示“身份已验证”，不负责数据权限。行级权限请使用 [RBAC](../plugins/rbac.md)，它基于已验证的身份解析租户与数据范围。

## 注意事项

- 不要在客户端假设“无 token 会被拒绝”，服务端守卫才是唯一依据。
- 登录后立即读取 `claims` 会得到 `undefined`，token 从下一次请求生效。
- 需要以其他用户身份操作时，发送该用户的 token，不要修改 `ctx.claims.sub`。

## 下一步

- [JWT](./jwt.md)
- [Session](./session.md)
- [RBAC 权限](../plugins/rbac.md)
