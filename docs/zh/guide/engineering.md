---
description: "仓库脚本、类型检查，以及 samples 示例应用的运行方式。"
---

# 工程实践

本页说明仓库脚本、类型检查与示例应用，适用于参与开发或运行完整示例的场景。

## 常用命令

| 命令                              | 作用                                                                       |
| --------------------------------- | -------------------------------------------------------------------------- |
| `bun install`                     | 安装依赖                                                                   |
| `bun run build`                   | 清空 `dist/`，打包 Node / 浏览器入口并生成 `.d.ts`                         |
| `bun run example`                 | 启动 Docker 服务 → 同步 schema → 生成客户端 → 监听并启动 `samples/main.ts` |
| `bun run test`                    | 完整回归：单元测试 + Docker 示例数据库/缓存验证                            |
| `bun test`                        | 仅运行单元测试（不启动 Docker）                                            |
| `bun run docs`                    | 本地启动文档站（英文 `/`，中文 `/zh/`）                                    |
| `bunx tsc -p tsconfig.types.json` | 类型检查 `src`、`samples`、`test`、`scripts`                               |

```bash
bun install --frozen-lockfile
bun run build
bun run example
```

## 示例应用

`samples/` 是一个完整应用，可运行于 MySQL 或 PostgreSQL，缓存支持 Redis 或 file，覆盖 RPC、JWT、中间件、异常过滤器、SSE、上传、静态资源与定时任务。

`bun run example` 会自动启动 `samples/compose.yaml` 中的 MySQL 与 Redis（高位端口，避免与其他本地数据库冲突），再同步 schema、写入种子数据并监听 `samples/main.ts`，无需手动准备数据库或配置 `.env.local`。默认使用 MySQL + Redis；若要切换 PostgreSQL 或 file 缓存，用环境变量覆盖：

```bash
# PostgreSQL + file 缓存（REDIS_URL 设为空即使用 file）
DATABASE_URL=postgresql://postgres:test_password@127.0.0.1:15433/tsrpc_samples REDIS_URL= bun run example
```

脚本启动的 Docker 服务在 Ctrl+C 停止应用后仍会保留，可按需执行 `docker compose -f samples/compose.yaml down` 移除。

`bun run test` 的示例部分会自动启动 compose 中的 MySQL / PostgreSQL / Redis，分别以 MySQL + Redis 缓存、PostgreSQL + file 缓存两种组合运行示例，通过真实 HTTP 校验数据库种子数据与缓存读写、TTL、锁、会话清理；Redis 场景还会从容器内检查键与 TTL。脚本结束会关闭应用进程并移除容器。

| 地址                                    | 说明           |
| --------------------------------------- | -------------- |
| `http://localhost:3000/api`             | RPC 端点       |
| `http://localhost:3000/oas`             | 运行时接口文档 |
| `http://localhost:3000/static/ping.txt` | 静态资源       |

示例应用的目录结构：

```text
samples/
├── main.ts              # 入口：组装 bootstrap
├── controllers.ts       # 汇总控制器
├── client.ts            # useClient<App> 类型化客户端
├── schema.orm           # 数据模型
├── features/            # auth / rbac / demo / cache / cron / sse / upload
├── infra/db.ts          # 连接与种子数据
├── public/              # 静态资源
└── compose.yaml         # MySQL / PostgreSQL / Redis 本地服务
```

## 构建与类型

- `scripts/build.ts` 将依赖及其子路径全部外部化，保证 zod 这类依赖 `instanceof` 的库只有一个实例；`/oas` 的 HTML 会内联进 Node 入口。
- `tsconfig.json` 只包含 `src`，用于产出声明文件；同时把 `@ofis/tsrpc` 映射到 `./src/index.ts`，让 `samples/` 在 Bun 下能解析到本地包。
- `tsconfig.types.json` 继承前者，关闭 emit、扩大 `rootDir`。
- 提交前执行 `bun fmt`，格式配置见 `bunfig.toml`。

## 注意事项

::: warning
`bun run example` 依赖 Docker；若本机未安装或未启动 Docker，脚本会在启动 compose 服务时失败。数据库不可达时会在同步 schema 或写入种子数据时失败。
:::

- 示例应用的种子账号为 `lead` / `lead`。
- 修改 `schema.orm` 后需重新执行 `bun run example` 生成客户端。

## 下一步

- [bootstrap 配置](../reference/bootstrap.md)
- [数据库组件](../plugins/orm.md)
