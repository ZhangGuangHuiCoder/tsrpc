---
description: Startup and shutdown order, example, hook failures, caveats.
---

# Lifecycle

- `bootstrap()` resolves after the port is bound and `onStart` completes; `app.url` is available then.

## Startup Order

```text
cache → orm → app hooks (onStart) → cors → oas → static → plugins → cron
```

1. Cache and database come up first, so `Db` works inside `onStart`.
2. `onStart` runs in declaration order; cron enters scheduling afterwards.
3. Custom plugins start after static assets and before cron.

## Shutdown Order

- On `SIGINT` / `SIGTERM`:

```text
cron → plugins → static → oas → cors → app hooks (onStop) → orm → cache
```

1. New requests stop first; cron stops first and waits for the in-flight tick.
2. `onStop` runs in reverse declaration order.
3. Database and cache close last, releasing connections and timers.

## Example

```ts
const app = await bootstrap({
  controllers,
  orm: { createClient },
  plugins: [{ name: "trace", onStart: () => console.info("trace ready") }],
  async onStart() {
    await Db.user.create({ data: { id: "seed" } });
  },
  async onStop() {
    console.info("bye");
  },
});
```

| Input / Action | Expected result                                           |
| -------------- | --------------------------------------------------------- |
| startup        | ORM ready → trace ready → app `onStart` → service address |
| Ctrl+C         | fully reversed                                            |

## Caveats

::: warning Hook failures

- An `onStart` throw fails startup: the framework releases the port and opened resources, then rethrows.
- An `onStop` throw is logged and the remaining steps continue.

:::

- Resources opened in a plugin's `onStart` must be released in its `onStop`.
- One app per process; a second `bootstrap` throws immediately.
- App hooks and plugin hooks share the type `() => void | Promise<void>`.

## Next Steps

- [bootstrap](./bootstrap.md): full options and boundaries
- [Custom Plugins](../plugins/custom.md): HTTP middleware, tail and lifecycle hooks
