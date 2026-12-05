---
layout: home

hero:
  name: "@ofis/tsrpc"
  text: "装饰器驱动的类型安全 RPC"
  tagline: "Zod 校验、JWT 与 Session 认证、SSE 流式推送，内置缓存、ORM、定时任务与接口文档。"
  image:
    src: /logo.svg
    alt: "@ofis/tsrpc logo"
  actions:
    - theme: brand
      text: 快速上手
      link: /zh/guide/
    - theme: alt
      text: API 参考
      link: /zh/reference/
    - theme: alt
      text: GitHub
      link: https://github.com/ZhangGuangHuiCoder/tsrpc

features:
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z"/><path d="M3 7.5 12 12l9-4.5"/><path d="M12 12v9"/></svg>
    title: 端到端类型
    details: "useClient<typeof app> 从控制器推导每个过程的入参与返回值，签名变化会直接出现在调用处。"
    link: /zh/guide/client
    linkText: 查看详情
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7.5 10 2.5 2.5-2.5 2.5"/><path d="M13 15h3.5"/></svg>
    title: 装饰器声明过程
    details: "Query、Mutation、SSE、Raw 四种过程；schema、中间件与文档元数据都写在声明处。"
    link: /zh/reference/decorators
    linkText: 查看详情
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5.5c0 4.2 2.9 7.6 7 9.5 4.1-1.9 7-5.3 7-9.5V6l-7-3Z"/><path d="m9.2 11.8 2 2 3.6-3.8"/></svg>
    title: 认证与流式
    details: "JWT 与 Session 开箱即用，每个请求都能拿到 claims 与 session；SSE 支持具名事件与断线重连。"
    link: /zh/auth/
    linkText: 查看详情
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><path d="M13.5 17h7M17 13.5v7"/></svg>
    title: 开箱即用的组件
    details: "缓存、ORM、静态资源、定时任务与 /oas 都是 bootstrap 选项；RBAC 通过 useRbac 启用。"
    link: /zh/plugins/
    linkText: 查看详情
---

## 快速开始

需要 Node.js ≥ 22，或 Bun ≥ 1.4。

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

const app = await bootstrap({ controllers: { hello: HelloController }, port: 3000 });

export type App = typeof app;
```

```ts
// client.ts
import { useClient } from "@ofis/tsrpc";

import type { App } from "./server";

const client = useClient<App>({ url: "http://localhost:3000/api" });
await client.hello.greet.query({ name: "world" }); // { message: "Hello, world" }
await client.hello.ping.mutate(); // { ok: true }
```

完整步骤见 [快速上手](/zh/guide/)。

## 文档导航

| 我想… | 阅读 |
| --- | --- |
| 跑通第一个服务 | [快速上手](/zh/guide/) |
| 理解路由与传输协议 | [核心概念](/zh/guide/concepts) |
| 直接调用运行中的接口 | `/oas`，由 `bootstrap({ oas })` 生成 |
| 查询配置项与签名 | [API 参考](/zh/reference/) |
| 了解行为变更 | [更新日志](/zh/changes/) |
