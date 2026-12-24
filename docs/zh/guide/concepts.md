---
description: 控制器、过程、过程类型、路由、请求流程、过程选项、约束。
---

# 核心概念

- `@Controller` 类就是控制器。
- 被装饰的方法就是过程（procedure）。
- Zod 负责入参校验。
- `typeof app` 把整份契约带到客户端。

## 控制器与过程

```ts
@Controller({ tag: "Demo" })
class EchoController {
  @Query({ schema: zod.object({ text: zod.string().min(1) }), summary: "回显" })
  echo(input: { text: string }) {
    return { text: input.text };
  }
}
```

- `controllers: { echo: EchoController }` 中的 `echo` 是过程前缀。
- 方法名默认就是过程名，可用 `name` 覆盖。
- 控制器可跨请求复用，不要在其中保存请求状态。

## 过程类型

| 装饰器      | 语义       | HTTP | 入参            | 返回值                          |
| ----------- | ---------- | ---- | --------------- | ------------------------------- |
| `@Query`    | 只读查询   | POST | 请求体          | JSON                            |
| `@Mutation` | 变更操作   | POST | 请求体          | JSON                            |
| `@SSE`      | 服务端推送 | GET  | `?input=<JSON>` | `SseSubject` / `ReadableStream` |
| `@Raw`      | 原生响应   | GET  | `?input=<JSON>` | `Response`，原样透传            |

- `@Query` 与 `@Mutation` 只在语义上区分，链路上都是 POST。
- 客户端对普通过程同时提供 `.query()` 与 `.mutate()`。

## 路由

- 路径为 `endpoint` + `/` + 控制器 key + `/` + 过程名，例如 `POST /api/echo/echo`。
- `endpoint` 默认 `/api`，会自动补上开头的 `/`、去掉结尾的 `/`。
- 精确匹配：多余斜杠或结尾斜杠都算未命中；未命中 404，方法不对 405，`OPTIONS` 返回 204。
- `port` 默认 `0`（系统分配），实际地址从 `app.url` 读取。

## 请求流程

```text
Request
  → HTTP 中间件
  → 路由匹配
  → 参数校验
  → RPC 中间件
  → 过程方法
  → JSON / SSE / 原生 Response
```

- 中间件的详细说明见[上下文与中间件](./context.md)。

## 过程选项

| 选项                                     | 作用                                 |
| ---------------------------------------- | ------------------------------------ |
| `name`                                   | 过程名，默认取方法名                 |
| `schema`                                 | Zod schema，例如 `zod.object({...})` |
| `summary` / `description` / `deprecated` | 仅影响 `/oas` 文档                   |
| `tag`（`@Controller`）                   | `/oas` 分组                          |

## 约束

- **警告：控制器状态**

- 控制器会被多个请求复用，不要把请求状态放在实例字段上。
- 需要跨方法共享的数据放在 `Ctx` 上。

::: info 只读语义

- `@Query` 的“只读”只是语义约定，链路上与 `@Mutation` 完全一致。
- 权限控制需要在服务端自行实现。

:::

## 下一步

- [装饰器](../reference/decorators.md)：完整签名
- [类型化客户端](./client.md)：代理调用与选项
- [参数校验](./validation.md)：Zod schema 与参数还原
