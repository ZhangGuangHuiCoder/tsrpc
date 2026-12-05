---
description: "Request body size limits: what changed, how to migrate, how to verify."
---

# Request body size limits

## What changed

A declared `Content-Length` is now checked before the body is read, so an oversized request is refused immediately instead of after the bytes arrive.

## Before and after

| Scenario | Before | Now |
| --- | --- | --- |
| Declared length over the limit | Decided while reading | 413 immediately |
| Declared length within the limit | Counted while reading | Accepted as declared |
| No length / chunked / invalid length | Counted while reading | Unchanged |
| Body exceeds the limit while streaming | 413 | 413 |
| Malformed multipart body | 400 | 400 |

Limits and defaults are unchanged: `maxBodySize` `200mb`, `maxJsonSize` `1mb`, `maxFileSize` `20mb`.

## Migration

1. No configuration change is needed.
2. Normal client and browser calls need no adjustment.
3. If a test builds a `Request` by hand and sets a `Content-Length` that does not match the body, remove the header — the request is then measured by its actual bytes.

::: warning
The declared length is trusted. A hand-built request whose header does not match its body does not reflect how a real HTTP client behaves, so it cannot be used to check size-limit behavior.
:::

## Verify

```bash
bun test test/http.test.ts
```

Manual: a request with an oversized declared length returns 413; a chunked body that exceeds the limit returns 413; a malformed multipart boundary returns 400.
