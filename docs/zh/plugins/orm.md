---
description: "@ofis/tsorm 接入、零配置、选项、生命周期、日志、约束。"
---

# 数据库

- [`@ofis/tsorm`](https://github.com/ZhangGuangHuiCoder/tsorm) 提供模型、迁移与类型化客户端。
- 本组件负责连接生命周期。
- `Db` 是客户端的静态门面，无需层层传递实例。

## 零配置接入

- 零配置：把 `schema.orm` 放在应用根目录并设置 `DATABASE_URL`。
- 结果：启动时自动构建客户端并启用组件。

```bash
npm install @ofis/tsorm
DATABASE_URL=postgresql://postgres:pass@127.0.0.1:5432/app
```

```ts
import { bootstrap, Db } from "@ofis/tsrpc";

await bootstrap({ controllers });

await Db.user.findMany();
```

## 生成客户端（可选）

```ts
import { generateOrmClient } from "@ofis/tsrpc";

await generateOrmClient(); // → src/generated/client.ts
```

- 自动发现：生成的文件会被自动发现（`src/generated/client.ts`、`generated/client.ts` 等），`Db` 随之获得完整类型。
- 自定义位置：通过 `bootstrap({ orm: { createClient } })` 传入。

```bash
tsorm push        # 直接同步 schema
tsorm migrate     # 应用迁移
tsorm deploy      # 部署迁移
```

## 配置

| 选项           | 类型                | 默认值                          | 行为                                 |
| -------------- | ------------------- | ------------------------------- | ------------------------------------ |
| `createClient` | function            | 自动发现                        | 生成的 `createClient`                |
| `connection`   | string              | `DATABASE_URL` / `POSTGRES_URL` | `postgresql://`、`mysql://` 等       |
| `schema`       | string              | `schema.orm`                    | 无生成文件时用于构建客户端的模型文件 |
| `maxAffected`  | number              | 无                              | 批量写入超过该行数时中止             |
| `logger`       | function \| `false` | 内置                            | 事件日志；`false` 关闭               |

```ts
await bootstrap({
  controllers,
  orm: {
    connection: process.env.DATABASE_URL,
    logger: (event) => console.debug(event.type, event.durationMs),
  },
});
```

## 生命周期

- **启动**：在缓存之后、`onStart` 与插件之前连接，因此 `onStart` 内即可使用 `Db`；连接失败会让 `bootstrap` 抛错并释放端口。
- **关闭**：cron 与 `onStop` 先结束，再调用 `$close()` 等待在途操作，最后关闭缓存与日志。
- 启动前或关闭后访问 `Db` 会抛错。

## 日志

| 事件                | 级别    | 内容            |
| ------------------- | ------- | --------------- |
| 查询                | `debug` | 耗时与 SQL      |
| 事务 begin / commit | `debug` | 耗时            |
| 连接 / 关闭         | `info`  | 耗时            |
| 失败                | `error` | 耗时、消息、SQL |

- 绑定参数不会记录，避免泄露业务数据。
- 自定义格式：传入 `logger` 回调。
- 完全关闭：传 `false`。

## 约束

::: info RBAC 集成

- `useRbac(Db, "user")` 使用的正是这里的 `Db`，见 [RBAC](./rbac.md)。

:::

- 切换数据库只需修改 `connection`，已有表与数据不会自动迁移。
- 没有生成文件时会退化为 `any`，需要类型请执行 `generateOrmClient()`。

## 下一步

- [RBAC 权限](./rbac.md)：分组、授权与数据范围
- [生命周期](../reference/lifecycle.md)：启动与关闭顺序
