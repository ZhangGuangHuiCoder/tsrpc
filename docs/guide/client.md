---
description: "useClient options, verbs per procedure kind, token storage and the @Raw URL rules."
---

# Typed client

`useClient<typeof app>` builds a proxy from the server type: `client.controller.procedure.verb()`.

## Create a client

```ts
import { useClient } from "@ofis/tsrpc";

import type { App } from "./server";

const client = useClient<App>({
  url: "http://localhost:3000/api",
  timeout: 5000,
});

await client.hello.greet.query({ name: "world" });
```

## Verbs

| Procedure | Call | Transport |
| --- | --- | --- |
| `@Query` / `@Mutation` | `.query()` / `.mutate()` | POST, JSON or multipart |
| `@SSE` | `.stream()` | GET, returns a subscription channel |
| `@Raw` | `fetch(url)` | GET, native `Response` |

A regular procedure is typed with both `query` and `mutate`; the difference is server-side semantics.

## Argument encoding

| Call | `params` on the wire |
| --- | --- |
| `f()` | `null` |
| `f(obj)` | `obj` |
| `f(['a','b'])` | `[['a','b']]`, a single array argument is wrapped once |
| `f(a, b)` | `[a, b]`, positional |
| Plain object containing `Blob` | `FormData`, arrays expand into repeated fields |
| `FormData` passed directly | Rejected: `RPC does not accept FormData` |

The server restores the same shape, see [Input validation](./validation.md).

## Options

| Option | Type | Description |
| --- | --- | --- |
| `url` | `string` | RPC endpoint, must match the server `endpoint` |
| `headers` | `HeadersInit` | Common request headers |
| `timeout` | `number` | Milliseconds via `AbortSignal`; not applied to SSE |
| `fetch` | `ClientFetch` | Custom request implementation (mini programs, tests) |
| `storage` | `TokenStorage` | Custom token storage (`get` / `set`) |

## Token

`ctx.sign()` sends the token through the `Set-Authorization: Bearer <token>` response header; the client stores it automatically (`localStorage` by default, memory fallback) and attaches `Authorization` to later requests. An empty header clears it.

::: tip
The sign-in request itself does not backfill `ctx.claims`; the token applies from the next request.
:::

## Calling @Raw

`@Raw` has no typed verb, so build the URL yourself:

```ts
const base = "http://localhost:3000/api";
const url = `${base.replace(/\/+$/, "")}/upload/logo`;
const res = await fetch(url); // native Response, no JSON decoding
const svg = await res.text();

// With input: ?input=<encodeURIComponent(JSON.stringify(params))>
const withParams = `${url}?input=${encodeURIComponent(JSON.stringify({ id: "logo" }))}`;
```

## Notes

- A failed call rejects with an `Error` whose `cause` carries `{ status, data }`.
- The generic must be the server `typeof app`, or the client type is empty.
- Without a global `fetch`, inject one with `useClient({ fetch })`.

## Next

- [Input validation](./validation.md)
- [Error handling](./errors.md)
- [SSE streaming](./streaming.md)
