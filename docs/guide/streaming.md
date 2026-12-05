---
description: "Server push with subject(), client subscription with .stream(), and channel lifecycle."
---

# SSE streaming

An `@SSE` procedure returns an `SseSubject` (or `ReadableStream<Uint8Array>`); the client subscribes with `.stream()`.

## Server

```ts
import { Controller, Ctx, SSE, subject } from "@ofis/tsrpc";

@Controller()
class NotifyController {
  @SSE()
  tick() {
    const stream = subject();
    const timer = setInterval(() => {
      stream.send({ at: Date.now(), user: Ctx.claims?.sub ?? null });
    }, 1000);

    stream.onClose(() => clearInterval(timer));
    stream.comment("connected");
    return stream;
  }
}
```

## Client

```ts
const channel = useClient<App>({ url: "http://localhost:3000/api" })
  .notify.tick.stream();

channel
  .onopen(() => console.log("connected"))
  .onmessage((event) => console.log(event.type, event.data))
  .onerror((event) => console.warn(event.type, event.reason));

channel.close(); // close on page unload
```

## Server API

| Method | Description |
| --- | --- |
| `send(data, opts?)` | Push data; objects are serialized as JSON |
| `sendEvent({ event, data, id, retry })` | Push a named event with reconnect hints |
| `comment(text)` | Heartbeat comment, ignored by the client but keeps the connection alive |
| `onClose(cb)` | Fires once when the channel ends (explicit close or client disconnect) |
| `close()` | End the stream; idempotent |

## Client channel

- `readyState` matches EventSource: `0` CONNECTING, `1` OPEN, `2` CLOSED.
- Reconnect backs off from 3 s up to 30 s and sends `Last-Event-ID`.
- A procedure error arrives as `event: error`, then the stream closes and does not reconnect.
- `timeout` does not apply to SSE; the token is refreshed from `Set-Authorization` and resent on reconnect.

## Notes

::: warning
A normally ended stream also counts as a failure and triggers reconnect. Call `close()` when the business ends, or send an explicit end event first.
:::

- Always register `onClose` to release timers and subscriptions, or every disconnect leaks.
- Reverse proxies must disable response buffering (the framework sends `x-accel-buffering: no`).

## Next

- [Error handling](./errors.md)
- [Upload and body limits](./upload.md)
