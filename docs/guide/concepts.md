---
description: Controllers, procedures, procedure kinds, routing, request pipeline, procedure options, caveats.
---

# Concepts

- A class marked with `@Controller` is a controller.
- Each decorated method is a procedure.
- Zod validates input.
- `typeof app` carries the whole contract to the client.

## Controllers and Procedures

```ts
@Controller({ tag: "Demo" })
class EchoController {
  @Query({ schema: zod.object({ text: zod.string().min(1) }), summary: "Echo" })
  echo(input: { text: string }) {
    return { text: input.text };
  }
}
```

- The key in `controllers: { echo: EchoController }` is the procedure prefix.
- The method name is the procedure name by default; `name` overrides it.
- Controllers are reused across requests; never keep request state on them.

## Procedure Kinds

| Decorator   | Semantics       | HTTP | Input           | Return                          |
| ----------- | --------------- | ---- | --------------- | ------------------------------- |
| `@Query`    | read-only query | POST | body            | JSON                            |
| `@Mutation` | mutation        | POST | body            | JSON                            |
| `@SSE`      | server push     | GET  | `?input=<JSON>` | `SseSubject` / `ReadableStream` |
| `@Raw`      | native response | GET  | `?input=<JSON>` | `Response`, passed through      |

- `@Query` and `@Mutation` differ in semantics only; both travel as POST.
- The client exposes both `.query()` and `.mutate()` on a regular procedure.

## Routing

- The path is `endpoint` + `/` + controller key + `/` + procedure name, e.g. `POST /api/echo/echo`.
- `endpoint` defaults to `/api`; a leading `/` is added and a trailing one removed.
- Matching is exact: extra or trailing slashes miss; a miss is 404, a wrong method is 405, `OPTIONS` returns 204.
- `port` defaults to `0` (system-assigned); read the bound address from `app.url`.

## Request Pipeline

```text
Request
  → HTTP middleware
  → route match
  → input validation
  → RPC middleware
  → procedure method
  → JSON / SSE / native Response
```

- See [Context and Middleware](./context.md) for middleware hooks.

## Procedure Options

| Option                                   | Effect                                      |
| ---------------------------------------- | ------------------------------------------- |
| `name`                                   | Procedure name, defaults to the method name |
| `schema`                                 | Zod schema, e.g. `zod.object({...})`        |
| `summary` / `description` / `deprecated` | `/oas` metadata only                        |
| `tag` (`@Controller`)                    | `/oas` group                                |

## Caveats

::: warning Controller state

- Controllers are reused across requests; do not store request state in instance fields.
- Put shared data on `Ctx`.

:::

::: info Read-only semantics

- "Read-only" on `@Query` is a semantic convention only; transport is identical to `@Mutation`.
- Enforce permissions on the server.

:::

## Next Steps

- [Decorators](../reference/decorators.md): full signatures
- [Typed Client](./client.md): proxy calls and options
- [Input Validation](./validation.md): Zod schemas and argument restoration
