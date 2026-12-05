---
description: "Connect @ofis/tsorm through bootstrap and read the client with the static Db facade."
---

# Database

[`@ofis/tsorm`](https://github.com/ZhangGuangHuiCoder/tsorm) owns models, migrations and the typed client; this component owns the connection lifecycle. The client is read through the static facade `Db`, so no instance is passed around.

## Zero configuration

Keep `schema.orm` at the application root and set `DATABASE_URL`; the client is built at startup and the component enables itself.

```bash
npm install @ofis/tsorm
DATABASE_URL=postgresql://postgres:pass@127.0.0.1:5432/app
```

```ts
import { bootstrap, Db } from "@ofis/tsrpc";

await bootstrap({ controllers });

await Db.user.findMany();
```

## Generate a client (optional)

Generate once when you need the full type:

```ts
import { generateOrmClient } from "@ofis/tsrpc";

await generateOrmClient(); // → src/generated/client.ts
```

The generated file is auto-discovered (`src/generated/client.ts`, `generated/client.ts`, ...), and `Db` is fully typed as a result. Pass `bootstrap({ orm: { createClient } })` for a custom location.

Sync the schema and run migrations:

```bash
tsorm push        # sync the schema directly
tsorm migrate     # apply migrations
tsorm deploy      # deploy migrations
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `createClient` | function | auto-discovered | The generated `createClient` |
| `connection` | string | `DATABASE_URL` / `POSTGRES_URL` | `postgresql://`, `mysql://`, ... |
| `schema` | string | `schema.orm` | Schema file used when no generated file exists |
| `maxAffected` | number | none | Abort a bulk write above this row count |
| `logger` | function \| `false` | built-in | Event log; `false` disables it |

```ts
await bootstrap({
  controllers,
  orm: {
    connection: process.env.DATABASE_URL,
    logger: (event) => console.debug(event.type, event.durationMs),
  },
});
```

## Lifecycle

- **Start**: connects after the cache and before `onStart` and plugins, so `Db` works inside `onStart`; a failed connection makes `bootstrap` throw and release the port.
- **Stop**: cron and `onStop` finish first, then `$close()` drains in-flight work, then the cache and log close.

`Db` before startup or after shutdown throws.

## Logging

| Event | Level | Content |
| --- | --- | --- |
| Query | `debug` | Duration and SQL |
| Transaction begin / commit | `debug` | Duration |
| Connect / close | `info` | Duration |
| Failure | `error` | Duration, message, SQL |

Bound parameters are never logged, to avoid leaking business data. Pass a `logger` callback for a custom format, or `false` to disable it.

## Notes

::: tip
`useRbac(Db, "user")` uses exactly this `Db`, see [RBAC](./rbac.md).
:::

- Switching databases only changes `connection`; existing tables and data are not migrated.
- Without a generated file, types degrade to `any`; run `generateOrmClient()` for types.

## Next

- [RBAC permissions](./rbac.md)
- [Lifecycle](../reference/lifecycle.md)
