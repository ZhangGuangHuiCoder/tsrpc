---
description: 服务端 SSE 通道、客户端订阅、服务端 API、通道生命周期、约束。
---

# SSE 流式推送

- `@SSE` 过程返回 `SseSubject`（或 `ReadableStream<Uint8Array>`）。
- 客户端通过 `.stream()` 订阅。

## 服务端

```ts
import { Controller, Ctx, SSE, useChannel } from "@ofis/tsrpc";

@Controller()
class NotifyController {
  @SSE()
  tick() {
    const stream = useChannel();
    const timer = setInterval(() => {
      stream.send({ at: Date.now(), user: Ctx.claims?.sub ?? null });
    }, 1000);

    stream.onClose(() => clearInterval(timer));
    stream.comment("connected");
    return stream;
  }
}
```

## 客户端

```ts
const channel = useClient<App>({ url: "http://localhost:3000/api" })
  .notify.tick.stream();

channel
  .onopen(() => console.log("connected"))
  .onmessage((event) => console.log(event.type, event.data))
  .onerror((event) => console.warn(event.type, event.reason));

channel.close(); // 页面卸载时关闭
```

## 服务端 API

| 方法                                    | 行为                                       |
| --------------------------------------- | ------------------------------------------ |
| `send(data, opts?)`                     | 推送数据，对象自动序列化为 JSON            |
| `sendEvent({ event, data, id, retry })` | 推送具名事件，并附带重连提示               |
| `comment(text)`                         | 心跳注释，客户端忽略但保持连接             |
| `onClose(cb)`                           | 通道结束（主动关闭或客户端断开）时触发一次 |
| `close()`                               | 结束流，幂等                               |

## 客户端通道

- `readyState` 与 EventSource 一致：`0` CONNECTING、`1` OPEN、`2` CLOSED。
- 断线后按 3 秒起步、最长 30 秒的指数退避重连，并携带 `Last-Event-ID`。
- 过程出错时先收到 `event: error`，随后流关闭且不再重连。
- `timeout` 对 SSE 不生效；token 会从 `Set-Authorization` 刷新并在重连时重发。

## 约束

- **警告：流正常结束**

- 流正常结束也会被视为失败并触发重连。
- 业务结束时请主动调用 `close()`，或发送明确的结束事件后关闭。

- 必须注册 `onClose` 清理定时器、订阅等资源，否则每次断开会泄漏。
- 反向代理需要关闭响应缓冲（框架已发送 `x-accel-buffering: no`）。

## 下一步

- [错误处理](./errors.md)：SSE 错误事件与状态码映射
- [文件上传与限制](./upload.md)：请求体大小限制
