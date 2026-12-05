---
description: "Built-in bootstrap capabilities and when to use each one."
---

# Components

Cache, database, static assets, cron and API docs are all `bootstrap` options; only `controllers` is required.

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

## Built-in components

| Component | Option | Entry point |
| --- | --- | --- |
| [RBAC permissions](./rbac.md) | — | `useRbac(Db, "user")` |
| [Cron jobs](./cron.md) | `crons: [JobClass]` | `@Job`, `Cron` |
| [Database](./orm.md) | `orm: { createClient }` | `Db` |
| [Static assets](./static.md) | `static: { root }` | ETag / Range / SPA fallback |
| [Cache](./cache.md) | `cache: { store }` | `Cache`, Session, job locks |
| [API docs site](./oas.md) | `oas: { password }` | `/oas`, `/oas/openapi.json` |
| [Custom plugins](./custom.md) | `plugins: [Plugin]` | HTTP middleware, tail, lifecycle hooks |

## Startup and shutdown

- Startup connects the cache and database first, then runs `onStart`, then starts cron.
- Shutdown reverses it: stop accepting requests and stop cron, run `onStop`, then release resources.

So `Db` is safe to use inside `onStart`. See [Lifecycle](../reference/lifecycle.md).

## Notes

::: tip
This site documents usage and contracts; `/oas` is generated at runtime from decorators and schemas and lists the real procedures. They complement each other.
:::

- `oas` is off by default and enabled by passing options.
- `static` is skipped entirely when `root` is missing.
- Session and cron locks depend on the cache; use Redis for multiple instances.

## Next

- [RBAC permissions](./rbac.md)
- [Cron jobs](./cron.md)
- [Database](./orm.md)
