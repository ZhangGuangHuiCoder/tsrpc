---
description: bootstrap 选项、装饰器、客户端动词、上下文字段、错误映射、导出。
---

# 概览

- 快速查阅公开 API 的签名、默认值与映射关系。

## bootstrap

```ts
bootstrap<T extends ControllerMap>(config: BootstrapConfig<T>): Promise<App<InferRouter<T>>>
```

| 选项          | 默认值      | 选项          | 默认值  |
| ------------- | ----------- | ------------- | ------- |
| `controllers` | 必填        | `endpoint`    | `/api`  |
| `port`        | `0`（随机） | `maxBodySize` | `200mb` |
| `maxJsonSize` | `1mb`       | `maxFileSize` | `20mb`  |

- 其余：`middlewares`、`filters`、`jwt`、`cache`、`orm`、`static`、`oas`、`crons`、`plugins`、`onStart`、`onStop` — [bootstrap](./bootstrap.md)。

## 装饰器

| 装饰器                                   | 用途                                                                |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `@Controller({ tag? })`                  | 控制器，`tag` 为 `/oas` 分组                                        |
| `@Query` / `@Mutation` / `@SSE` / `@Raw` | 过程；选项 `name`、`schema`、`summary`、`description`、`deprecated` |
| `@Middleware(...)`                       | 控制器或方法上的 RPC 中间件                                         |
| `@Catch(...)`                            | 异常过滤器                                                          |
| `@Job({ cronTime, ... })`                | 定时任务                                                            |

- 完整签名见[装饰器](./decorators.md)。

## 客户端

```ts
useClient<T>({ url, headers?, timeout?, fetch?, storage? }): InferClient<T>
```

| 过程                   | 动词                                |
| ---------------------- | ----------------------------------- |
| `@Query` / `@Mutation` | `.query()` / `.mutate()`，均为 POST |
| `@SSE`                 | `.stream()`                         |
| `@Raw`                 | `fetch(url)`                        |

- 详见[类型化客户端](../guide/client.md)。

## 上下文

| 字段                                 | 可写 |
| ------------------------------------ | ---- |
| `method`、`type`、`params`、`req`    | 否   |
| `claims`、`session`、`sign`、`clear` | 是   |

- 详见[上下文与中间件](../guide/context.md)。

## 错误

| 异常                      | 状态码                      |
| ------------------------- | --------------------------- |
| `ZodError`                | 400 `Invalid parameters`    |
| `cause.status` 在 400–599 | 该值                        |
| 其他                      | 500 `Internal server error` |

- 详见[错误处理](../guide/errors.md)。

## 其他导出

| 导出                              | 用途                       |
| --------------------------------- | -------------------------- |
| `useRbac` / `RbacService`         | 成员、继承、授权、数据范围 |
| `Db` / `generateOrmClient`        | ORM 客户端门面与生成       |
| `Cache`                           | 缓存访问与释放             |
| `Cron` / `Job` / `CronExpression` | 定时任务                   |
| `Ctx`                             | 当前请求上下文             |

## 约束

- **警告：包导出**

- `configureJwt` 与日志器不从包入口导出。
- JWT 通过 `bootstrap({ jwt })` 配置，业务日志请使用自己的日志器。

## 下一步

- [bootstrap](./bootstrap.md)：完整选项与行为边界
- [装饰器](./decorators.md)：签名与错误信息
- [错误处理](../guide/errors.md)：状态码映射与过滤器
