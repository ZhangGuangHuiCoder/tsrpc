---
description: Bootstrap options, decorators, client verbs, context fields, error mapping, exports.
---

# Overview

- Signatures, defaults and mappings for the public API at a glance.

## bootstrap

```ts
bootstrap<T extends ControllerMap>(config: BootstrapConfig<T>): Promise<App<InferRouter<T>>>
```

| Option        | Default      | Option        | Default |
| ------------- | ------------ | ------------- | ------- |
| `controllers` | required     | `endpoint`    | `/api`  |
| `port`        | `0` (random) | `maxBodySize` | `200mb` |
| `maxJsonSize` | `1mb`        | `maxFileSize` | `20mb`  |

- Others: `middlewares`, `filters`, `jwt`, `cache`, `orm`, `static`, `oas`, `crons`, `plugins`, `onStart`, `onStop` — [bootstrap](./bootstrap.md).

## Decorators

| Decorator                                | Purpose                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| `@Controller({ tag? })`                  | Controller; `tag` is the `/oas` group                                        |
| `@Query` / `@Mutation` / `@SSE` / `@Raw` | Procedures; options `name`, `schema`, `summary`, `description`, `deprecated` |
| `@Middleware(...)`                       | RPC middleware on a controller or method                                     |
| `@Catch(...)`                            | Exception filter                                                             |
| `@Job({ cronTime, ... })`                | Scheduled job                                                                |

- Full signatures: [Decorators](./decorators.md).

## Client

```ts
useClient<T>({ url, headers?, timeout?, fetch?, storage? }): InferClient<T>
```

| Procedure              | Verb                                |
| ---------------------- | ----------------------------------- |
| `@Query` / `@Mutation` | `.query()` / `.mutate()`, both POST |
| `@SSE`                 | `.stream()`                         |
| `@Raw`                 | `fetch(url)`                        |

- Details: [Typed Client](../guide/client.md).

## Context

| Field                                | Writable |
| ------------------------------------ | -------- |
| `method`, `type`, `params`, `req`    | no       |
| `claims`, `session`, `sign`, `clear` | yes      |

- Details: [Context & Middleware](../guide/context.md).

## Errors

| Exception                 | Status                      |
| ------------------------- | --------------------------- |
| `ZodError`                | 400 `Invalid parameters`    |
| `cause.status` in 400–599 | that value                  |
| anything else             | 500 `Internal server error` |

- Details: [Error Handling](../guide/errors.md).

## Other Exports

| Export                            | Purpose                                  |
| --------------------------------- | ---------------------------------------- |
| `useRbac` / `RbacService`         | Members, inheritance, grants, data scope |
| `Db` / `generateOrmClient`        | ORM client facade and generation         |
| `Cache`                           | Cache access and release                 |
| `Cron` / `Job` / `CronExpression` | Scheduled jobs                           |
| `Ctx`                             | Current request context                  |

## Caveats

::: warning Package exports

- `configureJwt` and the logger are not exported from the package entry.
- Configure JWT through `bootstrap({ jwt })` and use your own logger for business logs.

:::

## Next Steps

- [bootstrap](./bootstrap.md): full options and boundaries
- [Decorators](./decorators.md): signatures and error messages
- [Error Handling](../guide/errors.md): status mapping and filters
