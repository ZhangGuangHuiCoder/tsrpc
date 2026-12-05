---
description: "按主题归类的行为变更：影响、迁移与验证。"
---

# 更新日志

`@ofis/tsrpc` 处于 `0.x` 阶段，次版本升级可能包含行为变更。升级前请锁定版本并阅读本页。

## 变更列表

| 变更 | 影响范围 |
| --- | --- |
| [认证与 Session 行为](./auth-fastpath-and-session-anchor.md) | `ctx.claims`、Session 归属 |
| [请求体大小限制](./body-limit-content-length.md) | `maxBodySize`、`maxJsonSize`、`maxFileSize` |
| [入参编码规则](./parse-args-contract.md) | 客户端调用、Zod 校验 |

## 迁移清单

- 每个受保护过程都要写 `if (!ctx.claims?.sub) useException(..., { status: 401 })`，框架不会自动拒绝无 token 或无效 token 的请求。
- 不要通过修改 `ctx.claims.sub` 切换 Session 用户，应发送目标用户的 token。
- 手写 HTTP 请求要复现 SDK 的单数组包装规则。
- 测试中手工构造的 `Request` 不要设置与请求体不符的 `Content-Length`。
- 升级后执行 `bun test`，覆盖上述契约的核心路径。

## RBAC 查询

已有授权的级别保持不变，无需迁移。多个分组范围合并为单个 `groupId` 分支，`where()` 的结果可直接交给 ORM；非法级别会被忽略。条件授权按规范十进制字符串 ID 查找用户，带前导零的标识按字符串匹配。
