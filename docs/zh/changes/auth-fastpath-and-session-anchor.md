---
description: "认证与 Session 行为：变更内容、迁移方式与验证方法。"
---

# 认证与 Session 行为

## 变更内容

- 没有 `authorization` 头的请求不做认证，`ctx.claims` 为 `undefined`，请求继续执行。
- token 缺失、无效或过期时框架同样不拒绝请求：`ctx.claims` 为 `undefined`，由过程自己决定如何处理。
- `ctx.session` 始终属于签发 token 的那个用户，无法通过修改 `ctx.claims` 改指他人。

## 变更前后

| 行为 | 之前 | 现在 |
| --- | --- | --- |
| 无 token | 框架直接拒绝 | `ctx.claims` 为 `undefined`，请求继续 |
| 无效 / 过期 token | 框架返回 401 | `ctx.claims` 为 `undefined`，由业务判空后返回 401 |
| Session 归属 | 取自 `ctx.claims.sub` | 取自 token 本身 |
| 滑动续期 | 续期后重新校验 | 续期后的 token 从下一次请求生效 |

## 为什么这样设计

多数过程是公开的，无 token 的请求不应在业务代码执行前就失败。Session 归属跟着 token 走，过程即使改写了 `ctx.claims` 也不会读到其他用户的数据。

## 迁移

1. 所有读取 `ctx.claims.sub` 的过程都加上判空与 401：

   ```ts
   @Query()
   async profile(ctx: Ctx) {
     if (!ctx.claims?.sub) useException("请先登录", { status: 401 })
     return ctx.session.get("profile")
   }
   ```

2. 前端不要再依赖“无 token 会被框架拒绝”，以服务端守卫为准。
3. 需要以其他用户身份操作时，发送该用户的 token，不要改写 `ctx.claims.sub`。
4. 签发 token 的那次请求看不到该 token，token 从下一次请求生效。

## 验证

```bash
bun test test/auth.test.ts
```

手工验证：无 token 的公开请求返回 200；无有效 token 的受保护请求返回 401；改写 `ctx.claims.sub` 后 `ctx.session.get()` 读到的仍是原用户数据。
