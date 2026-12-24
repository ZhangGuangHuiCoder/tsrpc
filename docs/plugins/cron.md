---
description: Job classes, options, cron expressions, runtime control, multiple nodes, caveats.
---

# Cron Jobs

- A job is a class carrying `@Job` and implementing `onTick()`; it starts and stops with the app.

## Define a Job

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

## Register

```ts
// src/main.ts
import { bootstrap } from "@ofis/tsrpc";

import { HeartbeatJob } from "./cron/heartbeat";

const app = await bootstrap({ controllers, crons: [HeartbeatJob] });
```

- `crons` accepts `@Job` classes only; a class without the decorator fails at startup.
- The job name is the class name and must be unique per process.
- Only classes passed in explicitly run; use `Cron.register()` to add one at runtime.

## Options

| Option      | Type      | Default  | Behavior                             |
| ----------- | --------- | -------- | ------------------------------------ |
| `cronTime`  | `string`  | required | 6-field cron expression              |
| `start`     | `boolean` | `true`   | `false` registers without scheduling |
| `runOnInit` | `boolean` | `false`  | Run once right after the app starts  |
| `lockTtl`   | `number`  | `300`    | Distributed lock TTL in seconds      |

- `onTick()` is required, sync or async; do not keep state on the job instance.
- `onComplete()` is optional; runs only after a successful `onTick`.

## Expressions

- Six fields: `Sec Min Hour Day Month Week`, numbers only.

| Syntax  | Meaning                   |
| ------- | ------------------------- |
| `*`     | any                       |
| `a`     | single value              |
| `a,b`   | list                      |
| `a-b`   | range                     |
| `*/n`   | every n-th                |
| `a-b/n` | every n-th within a range |
| `a/n`   | every n-th from `a`       |

- `CronExpression` constants: `EVERY_SECOND`, `EVERY_5_SECONDS`, `EVERY_MINUTE`, `EVERY_5_MINUTES`, `EVERY_HOUR`, `EVERY_DAY_AT_MIDNIGHT`, `EVERY_DAY_AT_NOON`, `EVERY_WEEK`, `EVERY_MONTH`.

::: info Expression limits

- Unsupported: `MON`, `JAN`, `?`, `L`, `W`, `#`.
- When both day-of-month and day-of-week are constrained, both must match.
- Time base follows the process time zone (`TZ`); DST is not handled specially.

:::

## Runtime Control

```ts
Cron.list();                  // all live jobs
Cron.get("HeartbeatJob");     // throws when missing
Cron.has("HeartbeatJob");
Cron.pauseAll();
Cron.resumeAll();
Cron.register(NewJobClass);

const job = Cron.get("HeartbeatJob");
job.status();                 // { name, state, paused, running, nextRun, cronTime }
await job.trigger();          // run now
job.pause();                  // clear the timer, keep the in-flight run
job.resume();                 // recompute the next trigger
await job.remove();           // destroy the job
```

- `state` values: `stopped` / `idle` / `paused` / `destroyed`.

## Multiple Nodes

- Multiple machines need a shared cache (Redis, `bootstrap({ cache: { store: "redis", redisUrl } })`) so each trigger point runs once.
- A trigger is skipped while the previous run is still going.
- An `onTick` throw is logged and scheduling continues.
- `lockTtl` should exceed the longest single run, or a trigger may repeat.
- When the cache is unavailable, jobs still run: they may repeat but never miss.
- `runOnInit` runs once on every instance at startup.

## Caveats

::: info Startup and shutdown

- Jobs start scheduling after the app is ready, so database access is safe.
- Shutdown: cron stops first and waits for the in-flight tick.

:::

## Next Steps

- [Cache](./cache.md): cache drivers and job locks
- [Lifecycle](../reference/lifecycle.md): startup and shutdown order
