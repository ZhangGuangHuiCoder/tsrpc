---
description: 分组、授权、数据范围、条件授权、管理接口、约束。
---

# RBAC 权限

- 授权由分组、动作、数据范围和可选条件组成。
- 用户继承所属分组及全部祖先分组的授权。
- 分组层级决定可见数据；父子关系决定可继承的权限。

## 准备

1. 在 ORM schema 中加入 `Rbac` 模型并生成客户端。
2. 通过 `bootstrap({ orm })` 连接数据库。
3. 调用 `useRbac(Db, "user")`，第二个参数是用户模型名。

```ts
import { Db, useRbac } from "@ofis/tsrpc";

const rbac = useRbac(Db, "user").domain("north");

await rbac.addGroup("editors", 3, "Editors");
await rbac.addGroup("store-a", 6, "Store A");
await rbac.addParent("store-a", "editors");
await rbac.join(7, "store-a");
await rbac.grant("editors", "post:read", 0);

await rbac.can(7, "post:read");                      // true，继承自 editors
await rbac.where(7, "post:read");                    // { OR: [{ creatorId: 7 }] }
await rbac.assert(7, "post:read", { creatorId: 8 }); // 抛出 403
```

## 判定接口

| 场景               | 方法                                       | 结果                            |
| ------------------ | ------------------------------------------ | ------------------------------- |
| 是否有权限         | `can(userId, action, ctx?)`                | 至少一条授权满足条件时为 `true` |
| 列表 / 计数 / 搜索 | `where(userId, action, ctx?)`              | 查询条件，直接交给 ORM          |
| 单条记录           | `assert(userId, action, row, ctx?)`        | 允许则返回，否则抛 403          |
| 查看配置           | `permissions(userId)`、`grantsOf(groupId)` | 授权与条件文本，默认含祖先      |

```ts
const scope = await rbac.where(7, "post:read");
const where = rbac.mergeWhere(scope, { tenantId: "north", published: true });
```

- `mergeWhere` 使用 `AND` 组合，避免业务条件的 `OR` 覆盖数据范围。

## 数据范围

| 级别   | 行需满足                        | `where` 结果                         |
| ------ | ------------------------------- | ------------------------------------ |
| 0      | `creatorId` 为当前用户          | `{ OR: [{ creatorId: userId }] }`    |
| 1      | 该动作的全部数据                | `{}`                                 |
| 2–12   | `groupId` 属于 level ≥ 该值的组 | `{ OR: [{ groupId: { in: ids } }] }` |
| 无匹配 | 无可见数据                      | `{ OR: [] }`                         |

- 同一动作的多条授权取并集：级别 0、4、6 同时存在时，可见自己的数据与所有 level ≥ 4 的组的数据。
- 级别 1 覆盖全部。

## 条件授权

```ts
await rbac.grant("editors", "post:publish", 0, "user.score >= 100 && reviewed");
await rbac.can(7, "post:publish", { reviewed: true });
```

- 条件可用输入：传入的上下文与当前用户信息（从数据库读取）。
- 支持语法：比较、短路逻辑、属性访问与 `includes` 等白名单方法。
- 解析或求值异常视为不匹配。
- 长度上限 500 字符；示例的 MySQL 列宽为 256。

## 管理接口

| 操作 | 方法                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------- |
| 分组 | `groups()`、`group(id)`、`addGroup(id, level, name?)`、`deleteGroup(id)`；级别 1–12，创建后不可改     |
| 继承 | `parents(child)`、`addParent(child, parent)`、`deleteParent(...)`；自引用或成环抛 400，分组缺失抛 404 |
| 成员 | `members(groupId)`、`join`、`leave`、`leaveAll`、`groupsOf(userId)`                                   |
| 授权 | `grant(group, action, level, when?)`、`revoke(group, action, level?, when?)`                          |
| 租户 | `domain(id)` 返回限定于该 domain 的新视图                                                             |

## 约束

- **警告：租户隔离**

- RBAC 的 `domain` 只隔离权限数据，不会自动隔离业务表。
- 业务表与权限数据同库时，业务查询必须自带租户条件。

- 权限数据读取失败时按无权限处理：`can` 返回 `false`，`where` 返回空范围，`assert` 抛 403。
- 写入校验失败会返回 400 或 404。

## 下一步

- [数据库](./orm.md)：`@ofis/tsorm` 连接与 `Db` 门面
- [认证](../auth/index.md)：身份验证与守卫
