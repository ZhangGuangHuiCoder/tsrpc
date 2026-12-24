---
description: 插件结构、字段、HTTP 与 RPC 中间件区别、约束。
---

# 自定义插件

- 插件形如 `{ name, middleware?, tail?, onStart?, onStop? }`。
- 钩子可同步或异步。

```ts
import type { HttpMiddleware, Plugin } from "@ofis/tsrpc";

const trace: HttpMiddleware = async (ctx, next) => {
  const startedAt = Date.now();
  await next();
  ctx.set("x-cost-ms", String(Date.now() - startedAt));
};

const spaFallback: HttpMiddleware = async (ctx, next) => {
  if (ctx.path.startsWith("/app")) {
    ctx.res = new Response("<!doctype html><title>app</title>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    return;
  }
  await next();
};

const cleanup: Plugin = {
  name: "cleanup",
  onStart: () => console.info("ready"),
  onStop: async () => console.info("bye"),
};

await bootstrap({
  controllers,
  plugins: [
    { name: "trace", middleware: trace },
    { name: "spa", tail: spaFallback },
    cleanup,
  ],
});
```

## 字段

| 字段         | 行为                                                                              |
| ------------ | --------------------------------------------------------------------------------- |
| `middleware` | 在 RPC 处理之前按数组顺序执行；返回值被忽略，响应写在 `ctx.res`                   |
| `tail`       | 在静态资源之后运行，接管 RPC 之外的请求；调用 `next()` 表示不接管，无人接管则 404 |
| `onStart`    | 按声明顺序执行，早于 cron 调度；抛错会导致启动失败并释放端口                      |
| `onStop`     | 按声明的逆序执行，由 `SIGINT` / `SIGTERM` 触发；抛错只记录日志，其余步骤继续      |

## 与 RPC 中间件的区别

- HTTP 中间件拿到的是 `HttpContext`（`req` / `res` / `path` / `state` / `set` / `throw`），可以改响应头、直接返回响应。
- RPC 中间件通过 `@Middleware` 或 `bootstrap({ middlewares })` 注册，拿到 `Context`，可用 `Ctx`。
- `Ctx` 在 HTTP 中间件中不可用。

## 约束

- **警告：`tail` 与 RPC 端点**

- `tail` 不会处理 RPC 端点下的路径。
- 如果兜底逻辑需要区分接口与页面，先检查 `ctx.path` 是否在 `endpoint` 之下。

- 在 `onStart` 中打开的资源需要在 `onStop` 中释放，框架只负责释放端口。
- `name` 建议保持唯一，便于定位问题。

## 下一步

- [上下文与中间件](../guide/context.md)：中间件顺序与 `Ctx`
- [生命周期](../reference/lifecycle.md)：启动与关闭顺序
