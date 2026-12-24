---
description: bootstrap 签名、选项、默认值、返回值、行为边界、错误。
---

# bootstrap

- `bootstrap` 构建路由、装配内置能力、绑定端口并返回应用实例，调用即启动服务。

## 签名

```ts
function bootstrap<const T extends ControllerMap>(
  config: BootstrapConfig<T>,
): Promise<App<InferRouter<T>>>;
```

## 选项

| 选项                      | 类型            | 默认值      |
| ------------------------- | --------------- | ----------- |
| `controllers`             | `ControllerMap` | 必填        |
| `port`                    | `number`        | `0`（随机） |
| `endpoint`                | `string`        | `"/api"`    |
| `maxBodySize`             | `string`        | `"200mb"`   |
| `maxJsonSize`             | `string`        | `"1mb"`     |
| `maxFileSize`             | `string`        | `"20mb"`    |
| `middlewares` / `filters` | array           | 无          |
| `jwt` / `cache`           | object          | 无          |
| `orm` / `static` / `oas`  | object          | 无          |
| `crons`                   | array           | 无          |
| `plugins`                 | array           | 无          |
| `onStart` / `onStop`      | function        | 无          |

- 未传 `cache` 时，存在 `REDIS_URL` 自动使用 redis 缓存，否则使用文件缓存。
- 显式 `cache.store` 优先。

```ts
const app = await bootstrap({
  controllers: { hello: HelloController },
  port: 3000,
  jwt: { secret: process.env.JWT_SECRET, expiresIn: "7d" },
  cache: { store: "redis", redisUrl: process.env.REDIS_URL },
});

console.info(app.url.toString());
export type App = typeof app;
```

## 返回值

- `App<InferRouter<T>>` 是 `bootstrap` 绑定端口后的返回类型，包含以下字段：

| 字段          | 行为                             |
| ------------- | -------------------------------- |
| `endpoint`    | 归一化后的 RPC 路径前缀          |
| `controllers` | 启动时传入的控制器映射           |
| `url`         | 服务器地址                       |
| `handler`     | 不经过网络的请求处理器，便于测试 |

## 行为边界

- `port` 必须是非负整数；`endpoint` 自动补 `/`、去尾部 `/`，空字符串变为 `/`。
- 一个进程只能有一个应用；内置能力按进程共享。
- 认证信息自动解析，所有 RPC 中间件与过程方法都能直接读取 `ctx.claims`。
- `onStart` 正序执行，`onStop` 逆序执行；`SIGINT` / `SIGTERM` 触发优雅关闭。
- 启动失败会先释放端口与已打开的资源，再抛出异常。

## 常见错误

| 消息                                           | 原因                         |
| ---------------------------------------------- | ---------------------------- |
| `App already exists: only one app per process` | 同一进程重复调用             |
| `Port must be a non-negative integer`          | 端口非法                     |
| `XXX is missing @Job()`                        | `crons` 中存在未加装饰器的类 |

## 下一步

- [装饰器](./decorators.md)：签名与过程选项
- [生命周期](./lifecycle.md)：启动与关闭顺序
