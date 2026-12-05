---
description: "How arguments are encoded on the client and read on the server."
---

# Argument encoding

## What changed

The client and server now agree on every call shape: no arguments, one object, one array, several positional arguments, object field defaults and validation errors.

## Contract

| Call | Sent as | Read on the server |
| --- | --- | --- |
| `f()` | `null` | Retried as `{}` when the schema accepts it, so field defaults apply |
| `f(obj)` | `obj` | `obj` is the only argument |
| `f(['a','b'])` | `[['a','b']]` | Unwrapped once, so the wrapper is not treated as data |
| `f(a, b)` | `[a, b]` | Matched positionally by a tuple schema |
| Unknown field | Sent as-is | Dropped by an object schema |
| Invalid input | — | 400 with the validation issues in `data` |

## Why

The client has to tell one array argument apart from several positional arguments. The server has to accept `z.array(z.unknown())` as a single argument and let `z.object({ ... })` field defaults apply when the call has no arguments.

## Migration

1. SDK calls need no change.
2. Hand-written HTTP requests: `[["a","b"]]` for one array argument, `["a", 1]` for two arguments.
3. Put defaults on fields inside `z.object({ ... })`; any other schema only gets the fallback when it accepts `{}`.
4. Read client errors from `err.cause.data`, not from the message.

## Verify

```bash
bun test test/core.test.ts test/client.test.ts
```

Manual: `f()` applies field defaults; `f(['a','b'])` parses under `z.array(z.unknown())`; a tuple call succeeds; invalid input returns 400 with issues in `data`.
