---
description: 仓库脚本、示例应用、构建与类型、约束。
---

# 脚本与示例

- 本页说明仓库脚本、类型检查与示例应用，适用于参与开发或运行完整示例的场景。

## 常用命令

| 命令                              | 作用                                                                   |
| --------------------------------- | ---------------------------------------------------------------------- |
| `bun install`                     | 安装依赖                                                               |
| `bun run build`                   | 清空 `dist/`，打包 Node / 浏览器入口并生成 `.d.ts`                     |
| `bun run example`                 | 启动 PostgreSQL 16 → 同步 schema → 生成客户端 → 监听 `samples/main.ts` |
| `bun run test`                    | 完整回归：单元测试 + Docker PostgreSQL 示例数据库/缓存验证             |
| `bun test`                        | 仅运行单元测试（不启动 Docker）                                        |
| `bun run docs`                    | 本地启动文档站（英文 `/`，中文 `/zh/`）                                |
| `bunx tsc -p tsconfig.types.json` | 类型检查 `src`、`samples`、`test`、`scripts`                           |

```bash
bun install --frozen-lockfile
bun run build
bun run example
```

## 示例应用

- `samples/` 是完整应用，默认基于 PostgreSQL 16 + file 缓存（可通过 `REDIS_URL` 启用 Redis 缓存）。
- 覆盖范围：RPC、JWT、中间件、异常过滤器、SSE、上传、静态资源与定时任务。
- `bun run example` 自动启动 `samples/compose.yaml` 中的 PostgreSQL 16（高位端口，避免与其他本地数据库冲突），再同步 schema、写入种子数据并监听 `samples/main.ts`。
- 无需手动准备数据库或配置 `.env.local`。
- 通过 `REDIS_URL` 启用 Redis 缓存：

```bash
REDIS_URL=redis://127.0.0.1:6379 bun run example
```

- **Ctrl+C 后的 PostgreSQL 容器**：仍会保留；按需执行 `docker compose -f samples/compose.yaml down` 移除。
- `bun run test` 示例部分自动启动 compose 中的 PostgreSQL 16，通过真实 HTTP 校验数据库种子数据与缓存读写、TTL、锁、会话清理。
- 结束时关闭应用进程并移除容器。

| 地址                                    | 资源           |
| --------------------------------------- | -------------- |
| `http://localhost:3000/api`             | RPC 端点       |
| `http://localhost:3000/oas`             | 运行时接口文档 |
| `http://localhost:3000/static/ping.txt` | 静态资源       |

```text
samples/
├── main.ts              # 入口：组装 bootstrap
├── controllers.ts       # 汇总控制器
├── client.ts            # useClient<App> 类型化客户端
├── schema.orm           # 数据模型
├── features/            # auth / rbac / demo / cache / cron / sse / upload
├── infra/db.ts          # 连接与种子数据
├── public/              # 静态资源
└── compose.yaml         # PostgreSQL 16 本地服务
```

## 构建与类型

- `scripts/build.ts` 将依赖及其子路径全部外部化，保证 zod 这类依赖 `instanceof` 的库只有一个实例；`/oas` 的 HTML 会内联进 Node 入口。
- `tsconfig.json` 只包含 `src`，用于产出声明文件；同时把 `@ofis/tsrpc` 映射到 `./src/index.ts`，让 `samples/` 在 Bun 下能解析到本地包。
- `tsconfig.types.json` 继承前者，关闭 emit、扩大 `rootDir`。
- 提交前执行 `bun fmt`，格式配置见 `bunfig.toml`。

## 约束

- **警告：Docker 与数据库要求**

- `bun run example` 依赖 Docker；未安装或未启动 Docker 时，脚本会在启动 compose 服务时失败。
- 数据库不可达时，会在同步 schema 或写入种子数据时失败。

- 示例应用的种子账号为 `lead` / `lead`。
- 修改 `schema.orm` 后需重新执行 `bun run example` 生成客户端。

## 下一步

- [bootstrap 配置](../reference/bootstrap.md)：完整配置
- [数据库](../plugins/orm.md)：ORM 组件
