---
description: "Request-scoped state with the Ctx facade, and the two middleware onions."
---

# Context and middleware

`Ctx` is the static facade of the current request `Context`; it is passed along with the request and is available only inside a procedure method or an RPC middleware.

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

## Context fields

| Field | Writable | Content |
| --- | --- | --- |
| `method` / `type` | no | Procedure path and kind |
| `params` / `req` | no | Validated input and the raw `Request` |
| `claims` | yes | Verified JWT claims; `undefined` without a valid token |
| `session` | yes | Session service (`get` / `set` / `has` / `delete` / `toJSON` / `clear`) |
| `sign` / `clear` | yes | Issue or clear the client token |

Custom fields (`Ctx.traceId`, `Ctx.user`) are free-form; this is the only safe place for request state.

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

## Two middleware layers

| Layer | Signature | Access | Use |
| --- | --- | --- | --- |
| RPC | `(ctx, next)` with `Context` | `Ctx` | sign-in guards, business middleware |
| HTTP | `(ctx, next)` with `HttpContext` | `ctx.res`, `ctx.set()` | headers, CORS, fallbacks |

HTTP middleware is registered as `plugins[].middleware` and runs before RPC handling; `plugins[].tail` claims requests outside RPC after static assets. `Ctx` does not work in HTTP middleware.

## Notes

::: warning
A plain `throw new Error` carries no status and becomes 500; use `useException(message, { status })` when a status code is required.
:::

- Reading `Ctx` outside a procedure throws `Missing RPC context`.
- `params` is the validated input; the raw body stays on `req`.

## Next

- [Error handling](./errors.md)
- [Authentication](../auth/index.md)
- [Custom plugins](../plugins/custom.md)
