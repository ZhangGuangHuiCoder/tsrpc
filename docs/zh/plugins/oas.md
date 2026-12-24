---
description: 运行时 /oas 接口站、选项、元数据、安全、约束。
---

# 接口文档站（/oas）

- `/oas` 在运行时根据装饰器与 Zod schema 生成，列出当前服务真实的过程。
- 默认关闭。

## 启用

```ts
await bootstrap({
  controllers,
  oas: {
    username: "admin",
    password: process.env.OAS_PASSWORD,
    title: "My API",
    version: "1.0.0",
  },
});
```

- UI：`http://localhost:3000/oas`
- 规范：`http://localhost:3000/oas/openapi.json`

| 选项          | 默认值                      | 行为                                    |
| ------------- | --------------------------- | --------------------------------------- |
| `title`       | `package.json` 的 `name`    | 文档标题                                |
| `version`     | `package.json` 的 `version` | API 版本                                |
| `description` | 包描述                      | 文档描述                                |
| `username`    | `oas`                       | Basic 用户名                            |
| `password`    | 无                          | 设置后启用 Basic Auth；不设置则公开访问 |

## 文档元数据

```ts
@Controller({ tag: "User" })
class UserController {
  @Query({ summary: "查询用户", description: "按 id 查询", deprecated: false })
  get(input: { id: string }) {
    return input;
  }
}
```

- `tag` 控制分组。
- `summary` / `description` / `deprecated` 控制过程展示。
- 作用范围：只影响 `/oas`，不影响运行时行为。

## 安全

- **危险：对外开放的环境必须设置密码**

- 对外开放的环境必须设置 `oas.password`：站点会暴露全部过程描述与示例。
- Basic Auth 只是 base64 编码，生产环境必须配合 HTTPS。

## 约束

- 规范在启动时生成一次，过程有变动需重启服务。
- 路径只匹配 `/oas` 与 `/oas/`，其余返回 404。
- 本文档站讲用法，`/oas` 展示运行中的真实接口，两者互补。

## 下一步

- [自定义插件](./custom.md)：HTTP 中间件、tail 与生命周期钩子
- [bootstrap 配置](../reference/bootstrap.md)：完整配置
