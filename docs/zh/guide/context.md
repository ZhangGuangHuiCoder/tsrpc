---
description: Ctx 门面、上下文字段、中间件顺序、两层中间件、约束。
---

# 上下文与中间件

- `Ctx` 是当前请求 `Context` 的静态门面。
- 它随请求自动传递，只能在过程方法或 RPC 中间件内访问。

## 使用 Ctx

```ts
import { Controller, Ctx, Middleware, Query, type Context } from "@ofis/tsrpc";

const trace = (ctx: Context, next: () => Promise<unknown>) => {
  ctx.traceId = ctx.req?.headers.get("x-trace-id") ?? "none";
  return next();
};

@Controller()
@Middleware(trace)
class ProfileController {
  @Query()
  me() {
    return {
      method: Ctx.method,
      traceId: Ctx.traceId,
      sub: Ctx.claims?.sub ?? null,
    };
  }
}
```

## 上下文字段

| 字段              | 可写 | 内容                                                                  |
| ----------------- | ---- | --------------------------------------------------------------------- |
| `method` / `type` | 否   | 过程路径与类型                                                        |
| `params` / `req`  | 否   | 校验后的入参与原始 `Request`                                          |
| `claims`          | 是   | 已校验的 JWT claims；无有效 token 时为 `undefined`                    |
| `session`         | 是   | Session 服务（`get` / `set` / `has` / `delete` / `toJSON` / `clear`） |
| `sign` / `clear`  | 是   | 签发或清除客户端 token                                                |

- 自定义字段（`Ctx.traceId`、`Ctx.user`）自由读写，这是存放请求状态的唯一安全位置。

## 中间件

```ts
import { useException, type Middleware } from "@ofis/tsrpc";

const requireLogin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  return next();
};
```

- 用 `@Middleware(...)` 挂在控制器或方法上；全局中间件通过 `bootstrap({ middlewares })` 注册。
- 执行顺序：全局 → 控制器 → 方法；同一层中后声明的先执行。
- 异常过滤器方向相反：方法 → 控制器 → 全局。

## 两层中间件

| 层   | 签名                         | 可访问                 | 用途                 |
| ---- | ---------------------------- | ---------------------- | -------------------- |
| RPC  | `(ctx, next)`，`Context`     | `Ctx`                  | 登录校验、业务中间件 |
| HTTP | `(ctx, next)`，`HttpContext` | `ctx.res`、`ctx.set()` | 响应头、CORS、兜底   |

- `plugins[].middleware` 注册 HTTP 中间件，在 RPC 处理之前执行。
- `plugins[].tail` 在静态资源之后接管 RPC 之外的请求。
- `Ctx` 在 HTTP 中间件中不可用。

## 约束

- **警告：错误状态码**

- 普通 `throw new Error` 不带状态码，会被映射为 500。
- 需要指定状态码时使用 `useException(message, { status })`。

- `Ctx` 在过程之外访问会抛出 `Missing RPC context`。
- `params` 是校验后的入参，原始请求体在 `req` 上。

## 下一步

- [错误处理](./errors.md)：状态码映射与异常过滤器
- [认证与安全](../auth/index.md)：JWT 与 Session
- [自定义插件](../plugins/custom.md)：插件钩子
