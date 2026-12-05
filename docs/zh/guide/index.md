---
description: "安装 @ofis/tsrpc，创建一个最小的 RPC 服务与类型化客户端，并验证第一次调用。"
---

# 快速上手

本文从零创建一个可运行的服务，并调用第一个接口。

## 环境准备

- Node.js ≥ 22，或 Bun ≥ 1.4。
- TypeScript 5+，使用 TC39 标准装饰器：`target` 设为 `ES2022` 及以上，**不要**开启 `experimentalDecorators`。
- 一个进程只能启动一个应用，`bootstrap` 的 `controllers` 必填。

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "preserve",
    "moduleResolution": "bundler",
    "strict": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

## 安装

::: code-group

```bash [bun]
bun add @ofis/tsrpc
```

```bash [npm]
npm install @ofis/tsrpc
```

```bash [pnpm]
pnpm add @ofis/tsrpc
```

:::

## 创建服务端

```ts
// server.ts
import { Controller, Mutation, Query, bootstrap, zod } from "@ofis/tsrpc";

@Controller()
class HelloController {
  @Query({ schema: zod.object({ name: zod.string() }) })
  greet(input: { name: string }) {
    return { message: `Hello, ${input.name}` };
  }

  @Mutation()
  ping() {
    return { ok: true };
  }
}

const app = await bootstrap({
  controllers: { hello: HelloController },
  port: 3000,
});

export type App = typeof app;
```

- `@Controller()` 标记控制器，`controllers` 的 key 是过程前缀。
- `@Query` / `@Mutation` 声明过程，`schema` 负责入参校验。
- `bootstrap` 返回应用实例，调用即启动服务。

## 创建客户端

```ts
// client.ts
import { useClient } from "@ofis/tsrpc";

import type { App } from "./server";

const client = useClient<App>({ url: "http://localhost:3000/api" });

await client.hello.greet.query({ name: "world" }); // { message: "Hello, world" }
await client.hello.ping.mutate(); // { ok: true }
```

`useClient<App>` 根据服务端类型推导全部过程签名，`url` 必须与服务端 `endpoint` 一致（默认 `/api`）。

## 运行验证

```bash
curl -X POST http://localhost:3000/api/hello/greet \
  -H 'content-type: application/json' \
  -d '{"name":"world"}'
```

返回 `{"message":"Hello, world"}` 说明路由、校验与序列化都正常。

## 目录结构

单控制器的小项目可以直接平铺；规模变大后按功能拆分：

```text
src/
├── main.ts              # bootstrap 入口
├── controllers/
│   ├── index.ts         # 汇总所有控制器
│   └── hello.ts
├── middlewares/         # RPC 中间件
├── filters/             # 异常过滤器
└── generated/           # ORM 生成的客户端
```

## 下一步

- [核心概念](./concepts.md)：装饰器、路由与请求流程
- [类型化客户端](./client.md)
- [参数校验](./validation.md)
- [bootstrap 配置](../reference/bootstrap.md)
