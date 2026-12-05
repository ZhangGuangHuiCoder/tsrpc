---
description: "Authentication and Session behavior: what changed, how to migrate, how to verify."
---

# Authentication and Session behavior

## What changed

- A request without an `authorization` header is not authenticated; `ctx.claims` stays `undefined` and the request continues.
- A missing, invalid or expired token is not rejected by the framework either: `ctx.claims` stays `undefined` and your procedure decides what to do.
- `ctx.session` always belongs to the user the token was issued for; it cannot be redirected by editing `ctx.claims`.

## Before and after

| Behavior | Before | Now |
| --- | --- | --- |
| No token | Rejected by the framework | `ctx.claims` is `undefined`, request continues |
| Invalid / expired token | 401 from the framework | `ctx.claims` is `undefined`, your null check returns 401 |
| Session owner | Taken from `ctx.claims.sub` | Taken from the token itself |
| Sliding renewal | Token re-checked after renewal | Renewed token applies from the next request |

## Why

Most procedures are public, so tokenless requests should not fail before your code runs. Keeping the Session owner tied to the token means a procedure cannot accidentally read another user's Session by editing `ctx.claims`.

## Migration

1. Add a null check and a 401 to every procedure that reads `ctx.claims.sub`:

   ```ts
   @Query()
   async profile(ctx: Ctx) {
     if (!ctx.claims?.sub) useException("请先登录", { status: 401 })
     return ctx.session.get("profile")
   }
   ```

2. On the client, do not rely on the framework rejecting tokenless requests; the server-side guard is the authority.
3. To act as another user, send that user's token. Do not rewrite `ctx.claims.sub`.
4. The request that issues a token does not see it; the token applies from the next request.

## Verify

```bash
bun test test/auth.test.ts
```

Manual: a tokenless public request returns 200; a protected request without a valid token returns 401; editing `ctx.claims.sub` does not change what `ctx.session.get()` returns.
