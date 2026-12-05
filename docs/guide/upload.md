---
description: "Multipart uploads and request body size limits."
---

# Upload and body limits

When an input contains a `Blob` (`File` is also a `Blob`), the client switches to `multipart/form-data` automatically.

## Upload a file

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
await client.upload.file.mutate({ file }); // converted to FormData
```

- A top-level `Blob` field, or an array of them, triggers multipart; arrays expand into repeated fields.
- Nested objects are serialized as JSON, empty values are skipped, and the runtime writes the boundary.
- Passing `FormData` directly throws; the schema must declare `Blob`, or the field arrives as a string.

## Size limits

| Option | Scope | Default |
| --- | --- | --- |
| `maxBodySize` | Whole multipart body | `200mb` |
| `maxJsonSize` | JSON and urlencoded body | `1mb` |
| `maxFileSize` | Single file in multipart | `20mb` |

```ts
await bootstrap({
  controllers,
  maxBodySize: "200mb",
  maxJsonSize: "1mb",
  maxFileSize: "20mb",
});
```

Size strings look like `1mb` / `512kb`; units are lowercase and follow the number.

## Form field restoration

When a form is submitted, fields are restored by schema type:

- `number` / `boolean` become their types;
- objects and arrays are parsed from JSON text;
- a failed coercion keeps the original value and lets the schema report it;
- only fields declared in the schema are processed.

## Notes

::: tip
The default JSON body limit is small (`1mb`). Raise `maxJsonSize` only when large JSON is genuinely required.
:::

- Over the limit returns 413; malformed input returns 400.
- Use `@Raw` for downloads and build the GET URL yourself, see [Typed client](./client.md).

## Next

- [Static assets](../plugins/static.md)
- [Custom plugins](../plugins/custom.md)
