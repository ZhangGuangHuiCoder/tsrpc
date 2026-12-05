---
description: "The runtime /oas API reference site and its Basic Auth."
---

# API docs site (/oas)

`/oas` is generated at runtime from decorators and Zod schemas and lists the real procedures of the running service. It is off by default.

## Enable

```ts
await bootstrap({
  controllers,
  oas: {
    username: "admin",
    password: process.env.OAS_PASSWORD,
    title: "My API",
    version: "1.0.0",
  },
});
```

- UI: `http://localhost:3000/oas`
- Specification: `http://localhost:3000/oas/openapi.json`

| Option | Default | Description |
| --- | --- | --- |
| `title` | `name` from `package.json` | Docs title |
| `version` | `version` from `package.json` | API version |
| `description` | package description | Docs description |
| `username` | `oas` | Basic username |
| `password` | none | Enables Basic Auth when set; public otherwise |

## Metadata

```ts
@Controller({ tag: "User" })
class UserController {
  @Query({ summary: "Get user", description: "Look up by id", deprecated: false })
  get(input: { id: string }) {
    return input;
  }
}
```

`tag` controls grouping; `summary` / `description` / `deprecated` control presentation. All of them affect `/oas` only.

## Security

::: danger
Always set `oas.password` in a reachable environment. The site exposes every procedure description and example, and Basic Auth is base64 only, so production needs HTTPS.
:::

## Notes

- The specification is generated once at startup; restart after procedures change.
- Only `/oas` and `/oas/` match; anything else returns 404.
- This site documents usage; `/oas` shows the live API. They complement each other.

## Next

- [Custom plugins](./custom.md)
- [bootstrap options](../reference/bootstrap.md)
