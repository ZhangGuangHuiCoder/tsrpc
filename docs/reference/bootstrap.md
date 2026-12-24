---
description: Bootstrap signature, options, defaults, returns, boundaries, errors.
---

# bootstrap

- `bootstrap` builds routes, wires built-in capabilities, binds the port and returns the app; calling it starts the service.

## Signature

```ts
function bootstrap<const T extends ControllerMap>(
  config: BootstrapConfig<T>,
): Promise<App<InferRouter<T>>>;
```

## Options

| Option                    | Type            | Default      |
| ------------------------- | --------------- | ------------ |
| `controllers`             | `ControllerMap` | required     |
| `port`                    | `number`        | `0` (random) |
| `endpoint`                | `string`        | `"/api"`     |
| `maxBodySize`             | `string`        | `"200mb"`    |
| `maxJsonSize`             | `string`        | `"1mb"`      |
| `maxFileSize`             | `string`        | `"20mb"`     |
| `middlewares` / `filters` | array           | none         |
| `jwt` / `cache`           | object          | none         |
| `orm` / `static` / `oas`  | object          | none         |
| `crons`                   | array           | none         |
| `plugins`                 | array           | none         |
| `onStart` / `onStop`      | function        | none         |

- When `cache` is omitted, `REDIS_URL` in the environment selects the redis cache automatically; otherwise file cache.
- An explicit `cache.store` wins.

```ts
const app = await bootstrap({
  controllers: { hello: HelloController },
  port: 3000,
  jwt: { secret: process.env.JWT_SECRET, expiresIn: "7d" },
  cache: { store: "redis", redisUrl: process.env.REDIS_URL },
});

console.info(app.url.toString());
export type App = typeof app;
```

## Returns

- `App<InferRouter<T>>` is returned by `bootstrap` after binding the port, with these fields:

| Field         | Behavior                                       |
| ------------- | ---------------------------------------------- |
| `endpoint`    | Normalized RPC path prefix                     |
| `controllers` | Controller map passed at startup               |
| `url`         | Server address                                 |
| `handler`     | Request handler without the network, for tests |

## Boundaries

- `port` must be a non-negative integer; `endpoint` gains a leading `/`, loses a trailing one, and `""` becomes `/`.
- One app per process; built-in capabilities are shared by the process.
- Authentication is resolved automatically, so every RPC middleware and procedure can read `ctx.claims` directly.
- `onStart` runs forward, `onStop` reverse; `SIGINT` / `SIGTERM` trigger graceful shutdown.
- A failed startup releases the port and opened resources before rethrowing.

## Errors

| Message                                        | Cause                                 |
| ---------------------------------------------- | ------------------------------------- |
| `App already exists: only one app per process` | A second `bootstrap` call             |
| `Port must be a non-negative integer`          | Invalid port                          |
| `XXX is missing @Job()`                        | A `crons` entry without the decorator |

## Next Steps

- [Decorators](./decorators.md): signatures and procedure options
- [Lifecycle](./lifecycle.md): startup and shutdown order
