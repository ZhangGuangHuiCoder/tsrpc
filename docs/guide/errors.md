---
description: useException, status mapping, exception filters, client error shape, SSE errors.
---

# Error Handling

- `useException` is the framework's throw helper; exceptions map to a JSON body `{ code, message, data? }` by status.

## Throwing

```ts
import { Ctx, useException } from "@ofis/tsrpc";

if (!Ctx.claims?.sub) {
  useException("Login required", { status: 401, data: { reason: "no token" } });
}
```

- `cause` carries `{ status, data? }`.
- An `Error` instance marks the wrapped original exception; `status` is then not read.

## Status Mapping

| Exception                 | Status     | Message                                       |
| ------------------------- | ---------- | --------------------------------------------- |
| `ZodError`                | 400        | `Invalid parameters`, `data` holds the issues |
| `cause.status` in 400–599 | that value | custom                                        |
| anything else             | 500        | `Internal server error`                       |

- A 500 response returns the fixed message only; details stay in the server log.

## Exception Filters

```ts
import { Catch, Controller, Query } from "@ofis/tsrpc";

class DomainError extends Error {}

@Catch(DomainError)
class DomainFilter {
  catch(err: DomainError) {
    return { status: 409, message: err.message, data: { kind: "domain" } };
  }
}

@Controller()
@Catch(DomainFilter)
class OrderController {
  @Query()
  detail() {
    throw new DomainError("Order conflict");
  }
}
```

- A filter applies to a method, a controller, or globally through `bootstrap({ filters })`.
- Matching order is method → controller → global; the first match handles the exception.
- `catch` returns `{ status, message, data? }`; the framework builds the standard body.
- A filter without declared types matches every exception; with types it matches by `instanceof`.

## Client Side

```ts
try {
  await client.order.detail.query();
} catch (err) {
  const { status, data } = (err as Error & { cause?: { status?: number; data?: unknown } }).cause ?? {};
}
```

## SSE

- An SSE failure keeps the HTTP status unchanged; it sends `event: error` first, then closes the stream.
- Listen with `.onmessage` and check `event.type`.

## Caveats

- Do not `throw new Error` when a status is needed; it always becomes 500.
- A filter's declared type must match the thrown type, or it never matches.

## Next Steps

- [Context & Middleware](./context.md): middleware order and `Ctx`
- [SSE Streaming](./streaming.md): server push and reconnection
