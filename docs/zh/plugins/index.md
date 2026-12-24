---
description: bootstrap 配置项、内置组件、启动与关闭、约束。
---

# 概览

- `bootstrap` 配置项涵盖缓存、数据库、静态资源、定时任务与接口文档。
- 必填项只有 `controllers`。

```ts
await bootstrap({
  controllers,
  cache: { store: "file" },
  orm: { createClient },
  static: { root: "public", prefix: "/static" },
  oas: { password: process.env.OAS_PASSWORD },
  crons: [HeartbeatJob],
  plugins: [{ name: "trace", middleware: trace }],
});
```

## 内置组件

| 组件                      | 配置项                  | 入口                            |
| ------------------------- | ----------------------- | ------------------------------- |
| [RBAC 权限](./rbac.md)    | —                       | `useRbac(Db, "user")`           |
| [定时任务](./cron.md)     | `crons: [JobClass]`     | `@Job`、`Cron`                  |
| [数据库](./orm.md)        | `orm: { createClient }` | `Db`                            |
| [静态资源](./static.md)   | `static: { root }`      | ETag / Range / SPA 回退         |
| [缓存](./cache.md)        | `cache: { store }`      | `Cache`、Session、任务锁        |
| [接口文档站](./oas.md)    | `oas: { password }`     | `/oas`、`/oas/openapi.json`     |
| [自定义插件](./custom.md) | `plugins: [Plugin]`     | HTTP 中间件、tail、生命周期钩子 |

## 启动与关闭

- 启动时先连接缓存与数据库，再执行 `onStart`，最后开始调度定时任务。
- 关闭时顺序相反：先停止接收请求与定时任务，再执行 `onStop`，最后释放资源。
- `onStart` 中可以安全使用 `Db`；详见 [生命周期](../reference/lifecycle.md)。

## 约束

::: info 本文档站与 `/oas`

- 本文档站讲用法与契约。
- `/oas` 在运行时根据装饰器和 schema 生成，列出当前服务的真实过程，与本文档站互补。

:::

- `oas` 默认关闭，传入配置才启用。
- `static` 没有 `root` 时整项跳过。
- Session 与 cron 锁依赖缓存；多机部署请使用 Redis。

## 下一步

- [RBAC 权限](./rbac.md)：分组、授权与数据范围
- [定时任务](./cron.md)：任务类与调度
- [数据库](./orm.md)：`@ofis/tsorm` 接入
