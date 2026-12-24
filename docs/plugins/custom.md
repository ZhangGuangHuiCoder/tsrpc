---
description: Plugin shape, fields, HTTP vs RPC middleware, caveats.
---

# Custom Plugins

- A plugin is `{ name, middleware?, tail?, onStart?, onStop? }`.
- Hooks may be sync or async.

```ts
import type { HttpMiddleware, Plugin } from "@ofis/tsrpc";

const trace: HttpMiddleware = async (ctx, next) => {
  const startedAt = Date.now();
  await next();
  ctx.set("x-cost-ms", String(Date.now() - startedAt));
};

const spaFallback: HttpMiddleware = async (ctx, next) => {
  if (ctx.path.startsWith("/app")) {
    ctx.res = new Response("<!doctype html><title>app</title>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    return;
  }
  await next();
};

const cleanup: Plugin = {
  name: "cleanup",
  onStart: () => console.info("ready"),
  onStop: async () => console.info("bye"),
};

await bootstrap({
  controllers,
  plugins: [
    { name: "trace", middleware: trace },
    { name: "spa", tail: spaFallback },
    cleanup,
  ],
});
```

## Fields

| Field        | Behavior                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `middleware` | Runs in array order before RPC handling; the return value is ignored, write to `ctx.res`                               |
| `tail`       | Runs after static assets and claims requests outside RPC; `next()` means not claiming, and an unclaimed request is 404 |
| `onStart`    | Runs in declaration order, before cron scheduling; a throw fails startup and releases the port                         |
| `onStop`     | Runs in reverse order on `SIGINT` / `SIGTERM`; a throw is logged and the remaining steps continue                      |

## vs. RPC Middleware

- HTTP middleware receives `HttpContext` (`req` / `res` / `path` / `state` / `set` / `throw`) and can set headers or return a response directly.
- RPC middleware is registered with `@Middleware` or `bootstrap({ middlewares })`, receives `Context`, and can use `Ctx`.
- `Ctx` does not work in HTTP middleware.

## Caveats

::: warning `tail` and the RPC endpoint

- `tail` never handles paths under the RPC endpoint.
- If the fallback must distinguish API calls from pages, check whether `ctx.path` is under `endpoint` first.

:::

- Resources opened in `onStart` must be released in `onStop`; the framework only releases the port.
- Keep `name` unique to make troubleshooting easier.

## Next Steps

- [Context & Middleware](../guide/context.md): middleware order and `Ctx`
- [Lifecycle](../reference/lifecycle.md): startup and shutdown order
