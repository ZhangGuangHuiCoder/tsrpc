---
description: multipart 上传、体积限制、表单字段还原、约束。
---

# 文件上传与限制

- 入参中出现 `Blob`（`File` 也是 `Blob`）时，客户端自动改用 `multipart/form-data` 发送。

## 上传文件

```ts
// server.ts
@Controller()
class UploadController {
  @Mutation({ schema: zod.object({ file: zod.instanceof(Blob) }) })
  async file(input: { file: Blob }) {
    return { name: (input.file as File).name ?? "blob", size: input.file.size };
  }
}
```

```ts
// client.ts
const file = new File(["hello"], "hello.txt", { type: "text/plain" });
await client.upload.file.mutate({ file }); // 自动转为 FormData
```

- 普通对象顶层的 `Blob` 字段或 `Blob` 数组会触发 multipart，数组展开为重复字段。
- 嵌套对象序列化为 JSON，空值跳过，boundary 由运行时写入。
- 直接传 `FormData` 会抛错；schema 必须声明 `Blob`，否则字段以字符串到达。

## 体积限制

| 选项          | 范围                      | 默认值  |
| ------------- | ------------------------- | ------- |
| `maxBodySize` | 整个 multipart 请求体     | `200mb` |
| `maxJsonSize` | JSON 与 urlencoded 请求体 | `1mb`   |
| `maxFileSize` | multipart 中的单个文件    | `20mb`  |

```ts
await bootstrap({
  controllers,
  maxBodySize: "200mb",
  maxJsonSize: "1mb",
  maxFileSize: "20mb",
});
```

- 容量字符串形如 `1mb` / `512kb`，单位小写并紧跟数字。

## 表单字段还原

- `number` / `boolean` 转为对应类型。
- 对象与数组按 JSON 文本解析。
- 转换失败时保留原值，交由 schema 报错。
- 只处理 schema 中声明的字段。

## 约束

::: info JSON 请求体默认上限

- JSON 请求体默认上限（`1mb`）较小；只有确实需要接收大体积 JSON 时才调高 `maxJsonSize`。

:::

- 超过上限返回 413，格式错误返回 400。
- 下载文件：`@Raw`，自行拼接 GET URL — [类型化客户端](./client.md)。

## 下一步

- [静态资源](../plugins/static.md)：静态文件服务与路径规则
- [自定义插件](../plugins/custom.md)：HTTP 中间件与 tail 钩子
