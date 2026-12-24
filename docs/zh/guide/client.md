---
description: useClient 创建、调用方式、参数编码、客户端选项、token 存储、@Raw URL 规则、约束。
---

# 类型化客户端

- **`useClient<typeof app>`**: 基于服务端类型生成代理，调用形式为 `client.控制器.过程.动词()`。

## 创建客户端

```ts
import { useClient } from "@ofis/tsrpc";

import type { App } from "./server";

const client = useClient<App>({
  url: "http://localhost:3000/api",
  timeout: 5000,
});

await client.hello.greet.query({ name: "world" });
```

## 调用方式

| 过程类型               | 调用                     | 传输                    |
| ---------------------- | ------------------------ | ----------------------- |
| `@Query` / `@Mutation` | `.query()` / `.mutate()` | POST，JSON 或 multipart |
| `@SSE`                 | `.stream()`              | GET，返回订阅通道       |
| `@Raw`                 | `fetch(url)`             | GET，原生 `Response`    |

- 普通过程在类型上同时拥有 `query` 与 `mutate`，区别只在服务端语义。

## 参数编码

| 调用                 | 发送的 `params`                       |
| -------------------- | ------------------------------------- |
| `f()`                | `null`                                |
| `f(obj)`             | `obj`                                 |
| `f(['a','b'])`       | `[['a','b']]`，单个数组参数会再包一层 |
| `f(a, b)`            | `[a, b]`，位置参数                    |
| 含 `Blob` 的普通对象 | `FormData`，数组展开为重复字段        |
| 直接传 `FormData`    | 拒绝：`RPC does not accept FormData`  |

- 服务端按同一规则还原，见 [参数校验](./validation.md)。

## 选项

| 选项      | 类型           | 行为                                      |
| --------- | -------------- | ----------------------------------------- |
| `url`     | `string`       | RPC 端点，必须与服务端 `endpoint` 一致    |
| `headers` | `HeadersInit`  | 公共请求头                                |
| `timeout` | `number`       | 毫秒，通过 `AbortSignal` 生效；SSE 不适用 |
| `fetch`   | `ClientFetch`  | 自定义请求实现（小程序、测试）            |
| `storage` | `TokenStorage` | 自定义 token 存储（`get` / `set`）        |

## Token

- `ctx.sign()` 通过 `Set-Authorization: Bearer <token>` 响应头下发 token。
- 客户端自动保存（默认 `localStorage`，不可用时回退内存）。
- 后续请求自动带上 `Authorization`。
- 响应头为空值时清除 token。

::: info 登录请求

- 登录请求本身不会回填 `ctx.claims`，token 从下一次请求开始生效。

:::

## @Raw 的调用

- **`@Raw` 在类型层没有可用动词**: 需要自行拼接 URL（如下）。

```ts
const base = "http://localhost:3000/api";
const url = `${base.replace(/\/+$/, "")}/upload/logo`;
const res = await fetch(url); // 原生 Response，不做 JSON 解码
const svg = await res.text();

// 有入参时：?input=<encodeURIComponent(JSON.stringify(params))>
const withParams = `${url}?input=${encodeURIComponent(JSON.stringify({ id: "logo" }))}`;
```

## 约束

- 调用失败会抛出 `Error`，`cause` 携带 `{ status, data }`。
- 泛型必须是服务端的 `typeof app`，否则客户端类型为空。
- 环境没有全局 `fetch` 时，需通过 `useClient({ fetch })` 注入。

## 下一步

- [参数校验](./validation.md)：Zod schema 与参数还原
- [错误处理](./errors.md)：失败调用与错误信息
- [SSE 流式推送](./streaming.md)：服务端推送与重连
