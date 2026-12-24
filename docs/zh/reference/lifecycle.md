---
description: 启动与关闭顺序、示例、钩子失败、约束。
---

# 生命周期

- `bootstrap()` 在端口绑定且 `onStart` 完成后返回，此时 `app.url` 可用。

## 启动顺序

```text
cache → orm → app hooks（onStart）→ cors → oas → static → plugins → cron
```

1. 缓存与数据库最先就绪，因此 `onStart` 中可以使用 `Db`。
2. `onStart` 按声明顺序执行，之后 cron 才进入调度。
3. 自定义插件在静态资源之后、cron 之前启动。

## 关闭顺序

- 收到 `SIGINT` / `SIGTERM` 后：

```text
cron → plugins → static → oas → cors → app hooks（onStop）→ orm → cache
```

1. 先停止接收新请求，cron 最先停止并等待执行中的 tick。
2. `onStop` 按声明的逆序执行。
3. 最后关闭数据库与缓存，释放连接与定时器。

## 示例

```ts
const app = await bootstrap({
  controllers,
  orm: { createClient },
  plugins: [{ name: "trace", onStart: () => console.info("trace ready") }],
  async onStart() {
    await Db.user.create({ data: { id: "seed" } });
  },
  async onStop() {
    console.info("bye");
  },
});
```

| 输入/操作 | 期望结果                                           |
| --------- | -------------------------------------------------- |
| 启动      | ORM ready → trace ready → app `onStart` → 服务地址 |
| Ctrl+C    | 完全逆序                                           |

## 约束

- **警告：钩子抛错**

- `onStart` 抛错导致启动失败：框架会释放端口与已打开的资源，然后重新抛出异常。
- `onStop` 抛错只记录日志，其余步骤继续。

- 插件在 `onStart` 中打开的资源必须自行在 `onStop` 中释放。
- 一个进程只允许一个应用，第二次 `bootstrap` 会立即抛错。
- 应用钩子与插件钩子类型相同：`() => void | Promise<void>`。

## 下一步

- [bootstrap](./bootstrap.md)：完整选项与行为边界
- [自定义插件](../plugins/custom.md)：HTTP 中间件、tail 与生命周期钩子
