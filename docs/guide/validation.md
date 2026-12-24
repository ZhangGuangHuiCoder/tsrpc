---
description: Zod schemas, argument restoration, validation results, rules.
---

# Input Validation

- **`schema`**: Zod schema; the parsed result is the only argument of the procedure method.

## Basic Usage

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

## Argument Restoration

- Client and server share one encoding contract.

| Client call    | `params`      | Server result                                       |
| -------------- | ------------- | --------------------------------------------------- |
| `f()`          | `null`        | Treated as an empty object, so field defaults apply |
| `f(obj)`       | `obj`         | Validated as the only argument                      |
| `f(['a','b'])` | `[['a','b']]` | Restored to a single array argument                 |
| `f(a, b)`      | `[a, b]`      | Validated as positional arguments                   |

- Without a schema, an array means positional arguments and anything else is a single argument.
- A single array argument is unwrapped one level before validation.
- Object schemas ignore undeclared fields.
- Empty input lets object field defaults apply.
- A failed validation returns 400 with details in `data`.

## Verify

```ts
await client.user.update.mutate({ age: 18 }); // role === "user"
await client.user.update.mutate({ age: 18, role: "admin", extra: 1 }); // extra stripped
await client.user.pair.mutate("a", 1); // { a: "a", b: 1 }
```

## Rules

::: info Object field defaults

- Put defaults on fields inside `zod.object({...})`; only object schemas get the `{}` fallback for empty input.
- Hand-written HTTP requests must send `[["a","b"]]` for a single array argument.
- Put defaults on fields inside `zod.object({...})` so empty input applies them.

:::

## Next Steps

- [Error Handling](./errors.md): failed validation and error responses
- [Upload and Body Limits](./upload.md): request size limits
