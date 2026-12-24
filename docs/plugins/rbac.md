---
description: Groups, grants, data scopes, conditional grants, administration, caveats.
---

# RBAC Permissions

- A grant is a group, an action, a data scope and an optional condition.
- A user inherits grants from their groups and all ancestor groups.
- Group level decides visible rows; parent-child relations decide inheritance.

## Setup

1. Add the `Rbac` model to the ORM schema and generate the client.
2. Connect through `bootstrap({ orm })`.
3. Call `useRbac(Db, "user")`; the second argument is the user model name.

```ts
import { Db, useRbac } from "@ofis/tsrpc";

const rbac = useRbac(Db, "user").domain("north");

await rbac.addGroup("editors", 3, "Editors");
await rbac.addGroup("store-a", 6, "Store A");
await rbac.addParent("store-a", "editors");
await rbac.join(7, "store-a");
await rbac.grant("editors", "post:read", 0);

await rbac.can(7, "post:read");                      // true, inherited from editors
await rbac.where(7, "post:read");                    // { OR: [{ creatorId: 7 }] }
await rbac.assert(7, "post:read", { creatorId: 8 }); // throws 403
```

## Checks

| Need                  | Method                                     | Result                                                  |
| --------------------- | ------------------------------------------ | ------------------------------------------------------- |
| Capability check      | `can(userId, action, ctx?)`                | `true` when at least one grant satisfies its conditions |
| List / count / search | `where(userId, action, ctx?)`              | Query conditions, pass straight to the ORM              |
| Single row            | `assert(userId, action, row, ctx?)`        | Returns when allowed, throws 403 otherwise              |
| Inspect config        | `permissions(userId)`, `grantsOf(groupId)` | Grants and condition text, ancestors included           |

```ts
const scope = await rbac.where(7, "post:read");
const where = rbac.mergeWhere(scope, { tenantId: "north", published: true });
```

- `mergeWhere` combines with `AND`, so a business `OR` cannot override the data scope.

## Scope Levels

| Level    | Row requirement                                      | `where` result                       |
| -------- | ---------------------------------------------------- | ------------------------------------ |
| 0        | `creatorId` is the current user                      | `{ OR: [{ creatorId: userId }] }`    |
| 1        | All rows of the action                               | `{}`                                 |
| 2–12     | `groupId` belongs to a group with level ≥ this value | `{ OR: [{ groupId: { in: ids } }] }` |
| no match | Nothing visible                                      | `{ OR: [] }`                         |

- Grants on the same action are unioned: levels 0, 4 and 6 mean own rows plus every group at level ≥ 4.
- Level 1 covers everything.

## Conditional Grants

```ts
await rbac.grant("editors", "post:publish", 0, "user.score >= 100 && reviewed");
await rbac.can(7, "post:publish", { reviewed: true });
```

- Condition inputs: passed context and current user (loaded from the database).
- Supported: comparisons, short-circuit logic, property access, allow-listed methods such as `includes`.
- A parse or evaluation error means no match.
- Length cap: 500 characters; sample MySQL column is 256.

## Administration

| Operation   | Methods                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| Groups      | `groups()`, `group(id)`, `addGroup(id, level, name?)`, `deleteGroup(id)`; levels 1–12, fixed once created               |
| Inheritance | `parents(child)`, `addParent(child, parent)`, `deleteParent(...)`; self-reference or a cycle → 400, missing group → 404 |
| Membership  | `members(groupId)`, `join`, `leave`, `leaveAll`, `groupsOf(userId)`                                                     |
| Grants      | `grant(group, action, level, when?)`, `revoke(group, action, level?, when?)`                                            |
| Tenant      | `domain(id)` returns a view scoped to that domain                                                                       |

## Caveats

::: warning Tenant isolation

- RBAC `domain` isolates permission data only; it does not isolate business tables.
- On a shared database, business queries must carry their own tenant condition.

:::

- When permission data cannot be read, access is denied: `can` returns `false`, `where` returns an empty scope, `assert` throws 403.
- Write validation failures return 400 or 404.

## Next Steps

- [Database](./orm.md): `@ofis/tsorm` connection and `Db` facade
- [Authentication](../auth/index.md): identity verification and guards
