---
description: Authentication behavior, null checks, login, guards, authorization.
---

# Overview

- Authentication resolves identity from the `authorization` header; invalid or expired tokens leave `ctx.claims` as `undefined`.
- Guards are the only authority for protected procedures.

## Behavior

| Authorization header                 | Identity and claims                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| No `authorization` header, or blank  | No identity resolution; public procedures run, `ctx.claims` stays `undefined` |
| Header present but invalid / expired | No identity resolution, the request continues, `ctx.claims` stays `undefined` |
| Header present and valid             | `ctx.claims` is that token's payload and the Session identity is fixed        |

- `ctx.session`, `ctx.sign`, `ctx.clear` are always available.
- With sliding renewal on, a nearly expired token is renewed automatically.

::: danger Protected procedures

- A protected procedure must null-check `ctx.claims` and throw 401 itself.
- Do not assume an invalid token gets the request rejected.

:::

## Login

```ts
@Mutation()
async login() {
  await Ctx.sign({ sub: "user-1", role: "admin" });
  return { ok: true };
}
```

- `sign()` writes `Set-Authorization: Bearer <token>` and the current request header.
- The issuing request does not backfill `claims`.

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

- `@Middleware(...)` registers on a procedure or controller; `bootstrap({ middlewares })` registers a global guard.

| Header           | Public procedure | Protected procedure |
| ---------------- | ---------------- | ------------------- |
| none             | 200              | 401                 |
| `Bearer garbage` | 200              | 401                 |
| valid Bearer     | 200              | 200                 |

## Authorization

- `ctx.claims` means "identity verified" only; it does not decide data access.
- [RBAC](../plugins/rbac.md) resolves the tenant and data scope from the verified identity.

## Caveats

- Do not assume on the client that a missing token is rejected; the server guard is the only authority.
- Reading `claims` right after login returns `undefined`; the token applies to the next request.
- To act as another user, send that user's token instead of mutating `ctx.claims.sub`.

## Next Steps

- [JWT](./jwt.md): HS256 options and sliding renewal
- [Session](./session.md): per-user key-value storage
- [RBAC Permissions](../plugins/rbac.md): tenant and data scope
