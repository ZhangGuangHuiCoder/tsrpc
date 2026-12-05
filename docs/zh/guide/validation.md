---
description: "用 Zod 校验入参，以及客户端实参在服务端的还原规则。"
---

# 参数校验

`schema` 接收一个 Zod schema，校验后的结果就是过程方法的唯一入参。

## 基本用法

```ts
import { Controller, Mutation, Query, zod } from "@ofis/tsrpc";

const updateInput = zod.object({
  age: zod.number().int(),
  role: zod.string().default("user"),
});

@Controller()
class UserController {
  @Query({ schema: zod.object({ id: zod.string() }) })
  get(input: { id: string }) {
    return { id: input.id };
  }

  @Mutation({ schema: updateInput })
  update(input: zod.infer<typeof updateInput>) {
    return input;
  }

  @Mutation({ schema: zod.tuple([zod.string(), zod.number()]) })
  pair(a: string, b: number) {
    return { a, b };
  }
}
```

## 参数还原规则

客户端与服务端按同一套约定编码、解码：

| 客户端调用 | 链路 `params` | 服务端结果 |
| --- | --- | --- |
| `f()` | `null` | 按空对象处理，字段默认值生效 |
| `f(obj)` | `obj` | 作为唯一入参校验 |
| `f(['a','b'])` | `[['a','b']]` | 还原为单个数组参数 |
| `f(a, b)` | `[a, b]` | 按位置参数逐个校验 |

规则：

- 没有 schema 时，数组视为位置参数，其他值视为单个参数。
- 只有一个数组参数时，服务端会先解包一层再校验。
- 对象 schema 会忽略未声明的字段。
- 空输入时，对象字段的默认值生效。
- 校验失败返回 400，错误明细在 `data` 中。

## 验证效果

```ts
await client.user.update.mutate({ age: 18 }); // role === "user"
await client.user.update.mutate({ age: 18, role: "admin", extra: 1 }); // extra 被剥离
await client.user.pair.mutate("a", 1); // { a: "a", b: 1 }
```

## 注意事项

::: tip
默认值写在 `zod.object({...})` 的字段上，空输入时才会走 `{}` 兜底；非对象 schema 不会应用这层兜底。
:::

- 手写 HTTP 请求时，单个数组参数要写成 `[["a","b"]]`，否则会被拆成两个位置参数。
- 默认值写在 `zod.object({...})` 的字段上，空输入时才会生效。

## 下一步

- [错误处理](./errors.md)
- [文件上传与体积限制](./upload.md)
