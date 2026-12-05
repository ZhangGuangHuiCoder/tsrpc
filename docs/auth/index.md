---
description: "Authentication behavior, the null check your code owns, and how to write guards."
---

# Authentication

Identity resolution is automatic: when a request carries a valid token, `ctx.claims` holds that token's payload. Without a token, or with an invalid one, `ctx.claims` is `undefined` and the request still runs. The framework never rejects a request for you.

## Behavior

| Request | Behavior |
| --- | --- |
| No `authorization` header, or blank | No identity resolution; public procedures run, `ctx.claims` stays `undefined` |
| Header present but invalid / expired | No identity resolution, the request continues, `ctx.claims` stays `undefined` |
| Header present and valid | `ctx.claims` is that token's payload and the Session identity is fixed |

`ctx.session`, `ctx.sign` and `ctx.clear` are always available; with sliding renewal on, a nearly expired token is renewed automatically.

::: danger
A protected procedure must null-check `ctx.claims` and throw 401 itself. Do not assume an invalid token gets the request rejected.
:::

## Login

```ts
@Mutation()
async login() {
  await Ctx.sign({ sub: "user-1", role: "admin" });
  return { ok: true };
}
```

`sign()` writes `Set-Authorization: Bearer <token>` and the current request header; the issuing request does not backfill `claims`.

## Guards

```ts
import { Ctx, useException, type Middleware } from "@ofis/tsrpc";

export const requireLogin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  return next();
};

export const requireAdmin: Middleware = (ctx, next) => {
  if (!ctx.claims?.sub) useException("Login required", { status: 401 });
  if (ctx.claims.role !== "admin") useException("Forbidden", { status: 403 });
  return next();
};
```

Apply with `@Middleware(...)` on a procedure or controller; register a global guard with `bootstrap({ middlewares })`.

| Header | Public procedure | Protected procedure |
| --- | --- | --- |
| none | 200 | 401 |
| `Bearer garbage` | 200 | 401 |
| valid Bearer | 200 | 200 |

## Authorization

`ctx.claims` only means "identity verified"; it does not decide data access. For row-level access use [RBAC](../plugins/rbac.md), which resolves the tenant and data scope from the verified identity.

## Notes

- Do not assume on the client that a missing token is rejected; the server guard is the only authority.
- Reading `claims` right after login returns `undefined`; the token applies to the next request.
- To act as another user, send that user's token instead of mutating `ctx.claims.sub`.

## Next

- [JWT](./jwt.md)
- [Session](./session.md)
- [RBAC permissions](../plugins/rbac.md)
