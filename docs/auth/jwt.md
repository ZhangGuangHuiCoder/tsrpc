---
description: HS256 secret, options, sliding renewal, token verification, caveats.
---

# JWT

- HS256 is the only algorithm.
- `bootstrap({ jwt })` is the configuration entry; no separate initialization is needed.

## Options

| Option      | Type      | Default                     | Behavior                                              |
| ----------- | --------- | --------------------------- | ----------------------------------------------------- |
| `secret`    | `string`  | random 32 bytes per process | Signing key; a random value changes on restart        |
| `expiresIn` | `string`  | `7d`                        | Lifetime, supports `ms` / `s` / `m` / `h` / `d` / `w` |
| `sliding`   | `number`  | `0.6`                       | Renew when remaining < this fraction; `0` disables    |

```ts
await bootstrap({
  controllers,
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: "7d",
    sliding: 0.6,
  },
});
```

## Behavior

- `sign(claims)` requires a non-empty `sub` and writes `iat` / `exp`.
- `verify()` checks signature and expiry; a missing `sub` returns 401.
- `sign()` sends the token through the `Set-Authorization: Bearer <token>` response header.
- With `sliding` > 0, a token is renewed when its remaining lifetime falls below that fraction (default `0.6`), and the new token is sent through the response header; `0` disables renewal.
- Session refreshes its TTL on every read when `sliding` > 0, with no fraction threshold (see [Session](./session.md)).
- A secret shorter than 32 bytes logs a warning.

::: warning Explicit secret

- Without an explicit `secret`, every restart invalidates all tokens and multiple instances cannot verify each other's tokens.
- Mitigation: inject a long random value from the environment and share it across instances.

:::

## Verify

```ts
await Ctx.sign({ sub: "user-1", role: "admin" });
```

1. The response carries `Set-Authorization: Bearer ...`.
2. Later requests carry the `Authorization` header automatically.
3. A protected procedure sees `ctx.claims.sub`.
4. Changing any character in the token makes the protected procedure return 401.

## Caveats

- A 200 from login does not mean later requests carry the token; the client must store the response header first.
- For multiple instances, share `secret` and also share the Session cache (see [Session](./session.md)).

## Next Steps

- [Session](./session.md): per-user key-value storage
- [Cache Component](../plugins/cache.md): cache drivers and configuration
