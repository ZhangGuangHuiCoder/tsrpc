---
description: 装饰器签名、选项、行为边界、错误。
---

# 装饰器

- 装饰器只声明过程与配置，不改变方法本身的行为。

## 签名

```ts
Controller(options?: { tag?: string })
Query(options?: ProcedureOptions)
Mutation(options?: ProcedureOptions)
SSE(options?: ProcedureOptions)
Raw(options?: ProcedureOptions)
Catch(...args: Array<ExceptionType | ExceptionFilterRef>)
Middleware(...middlewares: Middleware[])
Job(options: { cronTime: string; start?: boolean; runOnInit?: boolean; lockTtl?: number })
```

- `ProcedureOptions` 为 `{ name?, schema?, summary?, description?, deprecated? }`。

## 选项

| 选项                                           | 适用         | 行为                              |
| ---------------------------------------------- | ------------ | --------------------------------- |
| `name`                                         | 过程         | 过程名，默认取方法名              |
| `schema`                                       | 过程         | Zod schema                        |
| `summary` / `description` / `deprecated`       | 过程         | 仅影响 `/oas`                     |
| `tag`                                          | `Controller` | `/oas` 分组                       |
| `cronTime` / `start` / `runOnInit` / `lockTtl` | `Job`        | 见 [定时任务](../plugins/cron.md) |

## 示例

```ts
import { Controller, Job, Mutation, Query, Raw, SSE, useChannel, zod } from "@ofis/tsrpc";

@Controller({ tag: "Example" })
class DemoController {
  @Query({ schema: zod.object({ id: zod.string() }), summary: "按 id 查询" })
  get(input: { id: string }) {
    return input;
  }

  @Mutation({ name: "create" })
  createInternal() {
    return { ok: true };
  }

  @SSE()
  events() {
    return useChannel();
  }

  @Raw()
  download() {
    return new Response("ok");
  }
}

@Job({ cronTime: "0 * * * * *" })
class Tick {
  async onTick() {}
}
```

## 行为边界

- 只支持 TC39 标准装饰器（TS 5+），不支持 `experimentalDecorators`。
- `@Query` 与 `@Mutation` 在类型层同为 `rpc`，链路都是 POST；`@SSE` 与 `@Raw` 为 GET。
- `@Raw` 必须返回 `Response`，否则 500。
- 中间件顺序为全局 → 控制器 → 方法，后声明的更靠外；过滤器方向相反。
- 任务缺少 `onTick`、重名或表达式非法时，在 `bootstrap` 阶段抛错。

## 常见错误

| 消息                                                | 原因                         |
| --------------------------------------------------- | ---------------------------- |
| `Duplicate procedure: prefix.name`                  | 两个过程解析到同一路径       |
| `Raw procedure ... must return a Response instance` | `@Raw` 返回值不是 `Response` |
| `Invalid parameters`（400）                         | schema 校验失败              |

## 下一步

- [bootstrap](./bootstrap.md)：完整选项与行为边界
- [核心概念](../guide/concepts.md)：装饰器、路由与请求流程
