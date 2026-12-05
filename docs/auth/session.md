---
description: "Per-user key-value storage: usage, TTL, concurrency and multi-instance deployment."
---

# Session

`ctx.session` is always available; data lives in the cache configured by `bootstrap({ cache })` and is isolated per user.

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

| Method | Description |
| --- | --- |
| `get(key)` | Read; `undefined` when absent |
| `set(key, value)` | Write and refresh the TTL |
| `has(key)` | Whether the key exists |
| `delete(key)` | Delete, returning whether anything was removed |
| `toJSON()` | Read everything |
| `clear()` | Clear the current user's session |

## Behavior

| Item | Description |
| --- | --- |
| TTL | Same as the JWT lifetime |
| Concurrent writes | Concurrent writes for one user may return 503; retry later |
| Reserved keys | `__proto__`, `constructor`, `prototype` are rejected |
| Identity | Decided only by the verified token of the current request |

## Identity source

- Session ownership is decided by the verified token; mutating `ctx.claims` does not switch users.
- When the request token changes, Session ownership changes with it.
- Reading or writing Session without a valid token returns 401.

## Multiple instances

Without a Redis URL the `file` cache is local to one machine and is not shared. Setting `REDIS_URL` switches to Redis automatically; the driver can also be set explicitly:

```ts
await bootstrap({
  controllers,
  cache: { store: "redis", redisUrl: process.env.REDIS_URL }, // explicit; omitting cache already uses REDIS_URL
  jwt: { secret: process.env.JWT_SECRET },
});
```

## Notes

::: tip
Session always uses the global cache and does not accept a custom store; to move Session, change `bootstrap({ cache })`.
:::

- On a 503 `Session is busy`, retry later instead of replaying the write immediately.
- Do not switch users by mutating `claims`; send the target user's token.

## Next

- [JWT](./jwt.md)
- [Cache component](../plugins/cache.md)
