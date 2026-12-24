---
description: Bootstrap options, built-in components, startup and shutdown, caveats.
---

# Overview

- `bootstrap` options cover cache, database, static assets, cron and API docs.
- Only `controllers` is required.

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

## Built-in Components

| Component                     | Option                  | Entry point                            |
| ----------------------------- | ----------------------- | -------------------------------------- |
| [RBAC permissions](./rbac.md) | —                       | `useRbac(Db, "user")`                  |
| [Cron jobs](./cron.md)        | `crons: [JobClass]`     | `@Job`, `Cron`                         |
| [Database](./orm.md)          | `orm: { createClient }` | `Db`                                   |
| [Static assets](./static.md)  | `static: { root }`      | ETag / Range / SPA fallback            |
| [Cache](./cache.md)           | `cache: { store }`      | `Cache`, Session, job locks            |
| [API docs site](./oas.md)     | `oas: { password }`     | `/oas`, `/oas/openapi.json`            |
| [Custom plugins](./custom.md) | `plugins: [Plugin]`     | HTTP middleware, tail, lifecycle hooks |

## Startup and Shutdown

- Startup connects the cache and database first, then runs `onStart`, then starts cron.
- Shutdown reverses it: stop accepting requests and stop cron, run `onStop`, then release resources.
- `Db` is safe to use inside `onStart`; see [Lifecycle](../reference/lifecycle.md).

## Caveats

::: info This site vs `/oas`

- This site documents usage and contracts.
- `/oas` is generated at runtime from decorators and schemas, lists the real procedures, and complements this site.

:::

- `oas` is off by default and enabled by passing options.
- `static` is skipped entirely when `root` is missing.
- Session and cron locks depend on the cache; use Redis for multiple instances.

## Next Steps

- [RBAC Permissions](./rbac.md): groups, grants and data scopes
- [Cron Jobs](./cron.md): job classes and scheduling
- [Database](./orm.md): `@ofis/tsorm` integration
