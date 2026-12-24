---
description: Multipart uploads, size limits, form field restoration, caveats.
---

# Upload & Limits

- When input contains a `Blob` (`File` is also a `Blob`), the client switches to `multipart/form-data` automatically.

## Upload a File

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

## Size Limits

| Option        | Scope                    | Default |
| ------------- | ------------------------ | ------- |
| `maxBodySize` | Whole multipart body     | `200mb` |
| `maxJsonSize` | JSON and urlencoded body | `1mb`   |
| `maxFileSize` | Single file in multipart | `20mb`  |

```ts
await bootstrap({
  controllers,
  maxBodySize: "200mb",
  maxJsonSize: "1mb",
  maxFileSize: "20mb",
});
```

- Size strings take the form `1mb` / `512kb`; units are lowercase and follow the number.

## Form Field Restoration

- `number` / `boolean` become their types.
- Objects and arrays are parsed from JSON text.
- A failed coercion keeps the original value and lets the schema report it.
- Only fields declared in the schema are processed.

## Caveats

::: info Default JSON body limit

- The default JSON body limit (`1mb`) is small; raise `maxJsonSize` only when large JSON is genuinely required.

:::

- Over the limit returns 413; malformed input returns 400.
- Downloads: `@Raw`, build the GET URL yourself — [Typed Client](./client.md).

## Next Steps

- [Static Assets](../plugins/static.md): serving files and path rules
- [Custom Plugins](../plugins/custom.md): HTTP middleware and tail hooks
