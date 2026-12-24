---
layout: home
hero:
  name: TSRPC
  text: "装饰器驱动的类型安全 RPC"
  tagline: "Zod 校验、JWT 与 Session 认证、SSE 流式推送，内置缓存、ORM、定时任务与接口文档。"
  image:
    src: https://tsorm.js.org/logo.svg
    alt: TSORM
  actions:
    - theme: brand
      text: 快速上手
      link: /zh/guide/
    - theme: alt
      text: API 参考
      link: /zh/reference/
features:
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z"/><path d="M3 7.5 12 12l9-4.5"/><path d="M12 12v9"/></svg>
    title: 端到端类型
    details: "`useClient<typeof app>` 从控制器推导每个过程的入参与返回值，签名变化会直接出现在调用处。"
    link: /zh/guide/client
    linkText: 查看详情
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7.5 10 2.5 2.5-2.5 2.5"/><path d="M13 15h3.5"/></svg>
    title: 装饰器声明过程
    details: "Query、Mutation、SSE、Raw 四种过程；schema、中间件与文档元数据都写在声明处；SSE 支持具名事件与断线重连。"
    link: /zh/reference/decorators
    linkText: 查看详情
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5.5c0 4.2 2.9 7.6 7 9.5 4.1-1.9 7-5.3 7-9.5V6l-7-3Z"/><path d="m9.2 11.8 2 2 3.6-3.8"/></svg>
    title: 认证与开箱组件
    details: "JWT 与 Session 开箱即用，每个请求都能拿到 claims 与 session；缓存、ORM、静态资源、定时任务与 /oas 都是 bootstrap 选项；RBAC 通过 useRbac 启用。"
    link: /zh/auth/
    linkText: 查看详情
---
