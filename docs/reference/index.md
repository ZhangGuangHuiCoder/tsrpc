---
description: "Cheat sheet: bootstrap options, decorators, client verbs, context fields, error mapping."
---

# API cheat sheet

Common interfaces and defaults at a glance; each detail lives on its own page.

## bootstrap

```ts
bootstrap<T extends ControllerMap>(config: BootstrapConfig<T>): Promise<App<InferRouter<T>>>
```

| Option | Default | Option | Default |
| --- | --- | --- | --- |
| `controllers` | required | `endpoint` | `/api` |
| `port` | `0` (random) | `maxBodySize` | `200mb` |
| `maxJsonSize` | `1mb` | `maxFileSize` | `20mb` |

Others: `middlewares`, `filters`, `jwt`, `cache`, `orm`, `static`, `oas`, `crons`, `plugins`, `onStart`, `onStop`. See [bootstrap](./bootstrap.md).

## Decorators

| Decorator | Purpose |
| --- | --- |
| `@Controller({ tag? })` | Controller; `tag` is the `/oas` group |
| `@Query` / `@Mutation` / `@SSE` / `@Raw` | Procedures; options `name`, `schema`, `summary`, `description`, `deprecated` |
| `@Middleware(...)` | RPC middleware on a controller or method |
| `@Catch(...)` | Exception filter |
| `@Job({ cronTime, ... })` | Scheduled job |

See [Decorators](./decorators.md).

## Client

```ts
useClient<T>({ url, headers?, timeout?, fetch?, storage? }): InferClient<T>
```

| Procedure | Verb |
| --- | --- |
| `@Query` / `@Mutation` | `.query()` / `.mutate()`, both POST |
| `@SSE` | `.stream()` |
| `@Raw` | `fetch(url)` |

See [Typed client](../guide/client.md).

## Context

| Field | Writable |
| --- | --- |
| `method`, `type`, `params`, `req` | no |
| `claims`, `session`, `sign`, `clear` | yes |

See [Context and middleware](../guide/context.md).

## Errors

| Exception | Status |
| --- | --- |
| `ZodError` | 400 `Invalid parameters` |
| `cause.status` in 400–599 | that value |
| anything else | 500 `Internal server error` |

See [Error handling](../guide/errors.md).

## Other exports

| Export | Purpose |
| --- | --- |
| `useRbac` / `RbacService` | Members, inheritance, grants, data scope |
| `Db` / `generateOrmClient` | ORM client facade and generation |
| `Cache` / `closeCache` | Cache access and release |
| `Cron` / `Job` / `CronExpression` | Scheduled jobs |
| `Ctx` | Current request context |
| `useApp` | Current app instance |

::: warning
`configureJwt` and the logger are not exported from the package entry. Configure JWT through `bootstrap({ jwt })` and use your own logger for business logs.
:::
