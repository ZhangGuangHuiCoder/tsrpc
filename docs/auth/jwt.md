---
description: "HS256 secret, lifetime, sliding renewal and client token storage."
---

# JWT

HS256 only. Configure it through `bootstrap({ jwt })`; no separate initialization is needed.

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `secret` | `string` | random 32 bytes per process | Signing key; a random value changes on restart |
| `expiresIn` | `string` | `7d` | Lifetime, supports `ms` / `s` / `m` / `h` / `d` / `w` |
| `sliding` | `boolean` | `true` | Renew when less than 60% of the lifetime remains |

```ts
await bootstrap({
  controllers,
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: "7d",
    sliding: true,
  },
});
```

## Behavior

- `sign(claims)` requires a non-empty `sub` and writes `iat` / `exp`.
- `verify()` checks signature and expiry; a missing `sub` returns 401.
- `sign()` sends the token through the `Set-Authorization: Bearer <token>` response header.
- With sliding renewal on, a token is renewed when less than 60% of its lifetime remains, and the new token is sent through the response header.
- A secret shorter than 32 bytes logs a warning.

::: warning
Without an explicit `secret`, every restart invalidates all tokens and multiple instances cannot verify each other's tokens. Inject a long random value from the environment and share it across instances.
:::

## Verify

```ts
await Ctx.sign({ sub: "user-1", role: "admin" });
```

1. The response carries `Set-Authorization: Bearer ...`.
2. Later requests carry the `Authorization` header automatically.
3. A protected procedure sees `ctx.claims.sub`.
4. Changing any character in the token makes the protected procedure return 401.

## Notes

- A 200 from login does not mean later requests carry the token; the client must store the response header first.
- For multiple instances, share `secret` and also share the Session cache (see [Session](./session.md)).

## Next

- [Session](./session.md)
- [Cache component](../plugins/cache.md)
