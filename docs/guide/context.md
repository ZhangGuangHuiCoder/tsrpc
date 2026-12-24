---
description: Ctx facade, context fields, middleware order, two middleware layers, caveats.
---

# Context & Middleware

- `Ctx` is the static facade of the current request `Context`.
- It is passed along with the request and available only inside a procedure method or an RPC middleware.

## Using Ctx

```ts
import { Controller, Ctx, Middleware, Query, type Context } from "@ofis/tsrpc";

const trace = (ctx: Context, next: () => Promise<unknown>) => {
  ctx.traceId = ctx.req?.headers.get("x-trace-id") ?? "none";
  return next();
};

@Controller()
@Middleware(trace)
class ProfileController {
  @Query()
  me() {
    return {
      method: Ctx.method,
      traceId: Ctx.traceId,
      sub: Ctx.claims?.sub ?? null,
    };
  }
}
```

## Context Fields

| Field             | Writable | Content                                                                 |
| ----------------- | -------- | ----------------------------------------------------------------------- |
| `method` / `type` | no       | Procedure path and kind                                                 |
| `params` / `req`  | no       | Validated input and the raw `Request`                                   |
| `claims`          | yes      | Verified JWT claims; `undefined` without a valid token                  |
| `session`         | yes      | Session service (`get` / `set` / `has` / `delete` / `toJSON` / `clear`) |
| `sign` / `clear`  | yes      | Issue or clear the client token                                         |

- Custom fields such as `Ctx.traceId` and `Ctx.user` are free-form; they are the only safe place for request state.

## Middleware

```ts
import { useException, type Middleware } from "@ofis/tsrpc";

const requireLogin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  return next();
};
```

- Apply with `@Middleware(...)` on a controller or method; register global middleware with `bootstrap({ middlewares })`.
- Order: global → controller → method; later declarations at the same level run first.
- Exception filters match in the opposite direction: method → controller → global.

## Two Middleware Layers

| Layer | Signature                        | Access                 | Use                                 |
| ----- | -------------------------------- | ---------------------- | ----------------------------------- |
| RPC   | `(ctx, next)` with `Context`     | `Ctx`                  | sign-in guards, business middleware |
| HTTP  | `(ctx, next)` with `HttpContext` | `ctx.res`, `ctx.set()` | headers, CORS, fallbacks            |

- `plugins[].middleware` registers HTTP middleware; runs before RPC handling.
- `plugins[].tail` claims requests outside RPC after static assets.
- `Ctx` does not work in HTTP middleware.

## Caveats

::: warning Error status

- Plain `throw new Error` carries no status and becomes 500.
- Use `useException(message, { status })` when a status code is required.

:::

- Reading `Ctx` outside a procedure throws `Missing RPC context`.
- `params` is the validated input; the raw body stays on `req`.

## Next Steps

- [Error Handling](./errors.md): status mapping and exception filters
- [Authentication](../auth/index.md): JWT and Session
- [Custom Plugins](../plugins/custom.md): plugin hooks
