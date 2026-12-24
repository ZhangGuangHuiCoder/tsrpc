---
description: Per-user key-value storage, session methods, TTL, identity source, multiple instances, caveats.
---

# Session

- `ctx.session` is always available.
- Data lives in the cache configured by `bootstrap({ cache })` and is isolated per user.

## Usage

```ts
@Query()
async profile() {
  if (!Ctx.claims?.sub) useException("Login required", { status: 401 });

  await Ctx.session.set("theme", "dark");
  return {
    sub: Ctx.claims.sub,
    theme: await Ctx.session.get("theme"),
    all: await Ctx.session.toJSON(),
  };
}
```

| Method            | Behavior                                       |
| ----------------- | ---------------------------------------------- |
| `get(key)`        | Read; `undefined` when absent                  |
| `set(key, value)` | Write and refresh the TTL                      |
| `touch(ttl?)`     | Refresh the TTL without changing data          |
| `has(key)`        | Whether the key exists                         |
| `delete(key)`     | Delete, returning whether anything was removed |
| `toJSON()`        | Read everything                                |
| `clear()`         | Clear the current user's session               |

```ts
@Query()
async sessionMethods() {
  const s = Ctx.session;

  await s.set("theme", "dark");            // write and refresh TTL
  const theme = await s.get("theme");      // "dark"
  const exists = await s.has("theme");     // true

  await s.touch();                         // refresh TTL to the JWT lifetime
  await s.touch(3600);                     // refresh TTL to 3600 seconds

  const all = await s.toJSON();            // { theme: "dark" }
  const removed = await s.delete("theme"); // true
  await s.clear();                         // clear this user's session

  return { theme, exists, all, removed };
}
```

## Behavior

- TTL: same as the JWT lifetime.
- With `sliding` > 0 (see [JWT](./jwt.md)), reading the session refreshes its TTL; `0` disables refresh.
- `touch(ttl?)` refreshes the TTL without changing data, even when `sliding` is `0`; omit `ttl` to use the JWT lifetime.
- Concurrent writes for one user may return 503; retry later.
- Reserved keys `__proto__`, `constructor`, `prototype` are rejected.
- Identity is decided only by the verified token of the current request.

## Identity Source

- Session ownership is decided by the verified token; mutating `ctx.claims` does not switch users.
- When the request token changes, Session ownership changes with it.
- Reading or writing Session without a valid token returns 401.

## Multiple Instances

- Without a Redis URL, `file` cache is local to one machine and is not shared.
- Setting `REDIS_URL` switches to Redis automatically.
- An explicit driver can also be set (below).

```ts
await bootstrap({
  controllers,
  cache: { store: "redis", redisUrl: process.env.REDIS_URL }, // explicit; omitting cache already uses REDIS_URL
  jwt: { secret: process.env.JWT_SECRET },
});
```

## Caveats

::: info Global cache

- Session always uses the global cache; it does not accept a custom store.
- To move Session, change `bootstrap({ cache })`.

:::

- On a 503 `Session is busy`, retry later instead of replaying the write immediately.
- Do not switch users by mutating `claims`; send the target user's token.

## Next Steps

- [JWT](./jwt.md): HS256 options and sliding renewal
- [Cache Component](../plugins/cache.md): cache drivers and configuration
