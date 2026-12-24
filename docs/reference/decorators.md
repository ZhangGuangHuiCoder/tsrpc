---
description: Decorator signatures, options, boundaries, errors.
---

# Decorators

- Decorators declare procedures and options only; they do not change the method itself.

## Signatures

```ts
Controller(options?: { tag?: string })
Query(options?: ProcedureOptions)
Mutation(options?: ProcedureOptions)
SSE(options?: ProcedureOptions)
Raw(options?: ProcedureOptions)
Catch(...args: Array<ExceptionType | ExceptionFilterRef>)
Middleware(...middlewares: Middleware[])
Job(options: { cronTime: string; start?: boolean; runOnInit?: boolean; lockTtl?: number })
```

- `ProcedureOptions` is `{ name?, schema?, summary?, description?, deprecated? }`.

## Options

| Option                                         | Applies to   | Behavior                                    |
| ---------------------------------------------- | ------------ | ------------------------------------------- |
| `name`                                         | procedures   | Procedure name, defaults to the method name |
| `schema`                                       | procedures   | Zod schema                                  |
| `summary` / `description` / `deprecated`       | procedures   | `/oas` only                                 |
| `tag`                                          | `Controller` | `/oas` group                                |
| `cronTime` / `start` / `runOnInit` / `lockTtl` | `Job`        | See [Cron](../plugins/cron.md)              |

## Example

```ts
import { Controller, Job, Mutation, Query, Raw, SSE, useChannel, zod } from "@ofis/tsrpc";

@Controller({ tag: "Example" })
class DemoController {
  @Query({ schema: zod.object({ id: zod.string() }), summary: "Get by id" })
  get(input: { id: string }) {
    return input;
  }

  @Mutation({ name: "create" })
  createInternal() {
    return { ok: true };
  }

  @SSE()
  events() {
    return useChannel();
  }

  @Raw()
  download() {
    return new Response("ok");
  }
}

@Job({ cronTime: "0 * * * * *" })
class Tick {
  async onTick() {}
}
```

## Boundaries

- TC39 standard decorators only (TS 5+); `experimentalDecorators` is unsupported.
- `@Query` and `@Mutation` are both `rpc` at the type level and POST on the wire; `@SSE` and `@Raw` are GET.
- `@Raw` must return a `Response`, otherwise 500.
- Middleware order is global → controller → method with later declarations outer; filters match in reverse.
- A job without `onTick`, a duplicate name or an invalid expression throws during `bootstrap`.

## Errors

| Message                                             | Cause                                   |
| --------------------------------------------------- | --------------------------------------- |
| `Duplicate procedure: prefix.name`                  | Two procedures resolve to the same path |
| `Raw procedure ... must return a Response instance` | `@Raw` returned a non-`Response`        |
| `Invalid parameters` (400)                          | Schema validation failed                |

## Next Steps

- [bootstrap](./bootstrap.md): full options and boundaries
- [Concepts](../guide/concepts.md): decorators, routing and the request pipeline
