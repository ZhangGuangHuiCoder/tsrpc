---
description: "Behavior changes by topic: impact, migration and verification."
---

# Changelog

`@ofis/tsrpc` is `0.x`: a minor bump may include behavior changes. Pin the version and read this page before upgrading.

## Changes

| Change | Area |
| --- | --- |
| [Authentication and Session behavior](./auth-fastpath-and-session-anchor.md) | `ctx.claims`, Session ownership |
| [Request body size limits](./body-limit-content-length.md) | `maxBodySize`, `maxJsonSize`, `maxFileSize` |
| [Argument encoding](./parse-args-contract.md) | Client calls, Zod validation |

## Migration checklist

- Every protected procedure needs `if (!ctx.claims?.sub) useException(..., { status: 401 })`; the framework does not reject tokenless or invalid-token requests.
- Do not switch Session users by editing `ctx.claims.sub`; send the target user's token.
- Hand-written HTTP requests must reproduce the SDK's single-array wrapping.
- Hand-built `Request` objects in tests should not set a `Content-Length` that differs from the body.
- Run `bun test` after upgrading to cover these contracts.

## RBAC queries

Existing grants keep their levels; no migration is needed. Multiple group scopes merge into one `groupId` branch, and `where()` can be passed straight to the ORM; illegal levels are ignored. Conditional grants look up users by canonical decimal string IDs, and identifiers with leading zeros match as strings.
