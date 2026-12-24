---
description: useException、状态码映射、异常过滤器、客户端错误结构、SSE 错误。
---

# 错误处理

- `useException` 是框架统一的抛错入口，并按状态码映射为 `{ code, message, data? }` 的 JSON 响应。

## 抛出错误

```ts
import { Ctx, useException } from "@ofis/tsrpc";

if (!Ctx.claims?.sub) {
  useException("Login required", { status: 401, data: { reason: "no token" } });
}
```

- `cause` 携带 `{ status, data? }`。
- `Error` 实例视为被包装的原始异常，不再读取 `status`。

## 状态码映射

| 异常                      | 状态码 | message                                |
| ------------------------- | ------ | -------------------------------------- |
| `ZodError`                | 400    | `Invalid parameters`，`data` 为 issues |
| `cause.status` 在 400–599 | 该值   | 自定义                                 |
| 其他                      | 500    | `Internal server error`                |

- 500 只返回固定文案，详细信息只写入服务端日志。

## 异常过滤器

```ts
import { Catch, Controller, Query } from "@ofis/tsrpc";

class DomainError extends Error {}

@Catch(DomainError)
class DomainFilter {
  catch(err: DomainError) {
    return { status: 409, message: err.message, data: { kind: "domain" } };
  }
}

@Controller()
@Catch(DomainFilter)
class OrderController {
  @Query()
  detail() {
    throw new DomainError("Order conflict");
  }
}
```

- 过滤器可挂在方法、控制器，或通过 `bootstrap({ filters })` 全局注册。
- 匹配顺序：方法 → 控制器 → 全局，首个匹配的过滤器处理异常。
- `catch` 返回 `{ status, message, data? }`，框架负责转成标准响应体。
- 未声明捕获类型的过滤器匹配全部异常；声明后按 `instanceof` 匹配。

## 客户端处理

```ts
try {
  await client.order.detail.query();
} catch (err) {
  const { status, data } = (err as Error & { cause?: { status?: number; data?: unknown } }).cause ?? {};
}
```

## SSE

- SSE 过程出错不改变 HTTP 状态，先推送 `event: error`，随后关闭流。
- 通过 `.onmessage` 监听并检查 `event.type`。

## 约束

- 需要状态码时不要直接 `throw new Error`，否则一律 500。
- 过滤器的捕获类型要与实际抛出的类型一致，否则不会命中。

## 下一步

- [上下文与中间件](./context.md)：中间件顺序与 `Ctx`
- [SSE 流式推送](./streaming.md)：服务端推送与重连
