---
description: "Startup and shutdown order of plugins, hooks, database and cache."
---

# Lifecycle

`bootstrap()` resolves after the port is bound and `onStart` completes; `app.url` is available then.

## Startup order

```text
cache → orm → app hooks (onStart) → cors → oas → static → plugins → cron
```

1. Cache and database come up first, so `Db` works inside `onStart`.
2. `onStart` runs in declaration order; cron enters scheduling afterwards.
3. Custom plugins start after static assets and before cron.

## Shutdown order

On `SIGINT` / `SIGTERM`:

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

Expected log: ORM ready → trace ready → app `onStart` → service address; fully reversed on Ctrl+C.

## Notes

::: warning
An `onStart` throw fails startup: the framework releases the port and opened resources, then rethrows. An `onStop` throw is logged and the remaining steps continue.
:::

- Resources opened in a plugin's `onStart` must be released in its `onStop`.
- One app per process; a second `bootstrap` throws immediately.
- App hooks and plugin hooks share the type `() => void | Promise<void>`.

## Next

- [bootstrap](./bootstrap.md)
- [Custom plugins](../plugins/custom.md)
