---
description: 任务类、任务选项、cron 表达式、运行时控制、多节点、约束。
---

# 定时任务

- 任务是带 `@Job` 装饰器并实现 `onTick()` 的类，随应用启动与停止。

## 定义任务

```ts
// src/cron/heartbeat.ts
import { CronExpression, Job, type IJob } from "@ofis/tsrpc";

@Job({ cronTime: CronExpression.EVERY_MINUTE, runOnInit: true })
export class HeartbeatJob implements IJob {
  async onTick() {
    console.info("heartbeat");
  }
}
```

## 注册

```ts
// src/main.ts
import { bootstrap } from "@ofis/tsrpc";

import { HeartbeatJob } from "./cron/heartbeat";

const app = await bootstrap({ controllers, crons: [HeartbeatJob] });
```

- `crons` 只接受带 `@Job` 的类，缺失装饰器会在启动时报错。
- 任务名即类名，同一进程内必须唯一。
- 只有显式传入的类才会运行；运行时可用 `Cron.register()` 追加。

## 任务选项

| 选项        | 类型      | 默认值  | 行为                   |
| ----------- | --------- | ------- | ---------------------- |
| `cronTime`  | `string`  | 必填    | 6 段 cron 表达式       |
| `start`     | `boolean` | `true`  | `false` 只注册不调度   |
| `runOnInit` | `boolean` | `false` | 应用启动后立即执行一次 |
| `lockTtl`   | `number`  | `300`   | 分布式锁有效期（秒）   |

- `onTick()` 必填，可同步或异步；不要在任务实例上保存状态。
- `onComplete()` 可选，仅在 `onTick` 成功后执行。

## Cron 表达式

- 六段：`秒 分 时 日 月 周`，仅支持数字。

| 语法    | 含义             |
| ------- | ---------------- |
| `*`     | 任意值           |
| `a`     | 单值             |
| `a,b`   | 列表             |
| `a-b`   | 区间             |
| `*/n`   | 每 n 个          |
| `a-b/n` | 区间内每 n 个    |
| `a/n`   | 从 a 开始每 n 个 |

- `CronExpression` 常量：`EVERY_SECOND`、`EVERY_5_SECONDS`、`EVERY_MINUTE`、`EVERY_5_MINUTES`、`EVERY_HOUR`、`EVERY_DAY_AT_MIDNIGHT`、`EVERY_DAY_AT_NOON`、`EVERY_WEEK`、`EVERY_MONTH` 等。

::: info 表达式限制

- 不支持：`MON`、`JAN`、`?`、`L`、`W`、`#`。
- 日与周同时受限时，两者都需满足。
- 时间基准跟随进程时区（`TZ`），不特殊处理夏令时。

:::

## 运行时控制

```ts
Cron.list();                  // 所有存活任务
Cron.get("HeartbeatJob");     // 不存在时抛错
Cron.has("HeartbeatJob");
Cron.pauseAll();
Cron.resumeAll();
Cron.register(NewJobClass);

const job = Cron.get("HeartbeatJob");
job.status();                 // { name, state, paused, running, nextRun, cronTime }
await job.trigger();          // 立即执行一次
job.pause();                  // 清除定时器，不打断执行中的任务
job.resume();                 // 重新计算下一次触发
await job.remove();           // 销毁任务
```

- `state` 取值：`stopped` / `idle` / `paused` / `destroyed`。

## 多节点

- 多机部署需要共享缓存（Redis，`bootstrap({ cache: { store: "redis", redisUrl } })`），以保证同一触发点只执行一次。
- 同一触发点不会重叠执行，上一次未结束时本次跳过。
- `onTick` 抛错只记录日志，调度继续。
- `lockTtl` 应大于单次执行的最长耗时，否则可能重复执行。
- 缓存不可用时任务仍会执行，可能重复，但不会漏跑。
- `runOnInit` 在每个实例启动时都会执行一次。

## 约束

::: info 启动与关闭

- 任务在应用启动完成后才开始调度，因此可以安全访问数据库。
- 关闭时 cron 最先停止，并等待执行中的 tick 结束。

:::

## 下一步

- [缓存](./cache.md)：缓存驱动与任务锁
- [生命周期](../reference/lifecycle.md)：启动与关闭顺序
