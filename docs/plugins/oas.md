---
description: Runtime /oas site, options, metadata, security, caveats.
---

# API Docs (/oas)

- `/oas` is generated at runtime from decorators and Zod schemas; it lists the real procedures of the running service.
- It is off by default.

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

| Option        | Default                       | Behavior                                      |
| ------------- | ----------------------------- | --------------------------------------------- |
| `title`       | `name` from `package.json`    | Docs title                                    |
| `version`     | `version` from `package.json` | API version                                   |
| `description` | package description           | Docs description                              |
| `username`    | `oas`                         | Basic username                                |
| `password`    | none                          | Enables Basic Auth when set; public otherwise |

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

- `tag` controls grouping.
- `summary` / `description` / `deprecated` control presentation.
- Scope: affects `/oas` only; no runtime behavior change.

## Security

::: danger Set `oas.password` in reachable environments

- Always set `oas.password` in a reachable environment: the site exposes every procedure description and example.
- Basic Auth is base64 only, so production needs HTTPS.

:::

## Caveats

- The specification is generated once at startup; restart after procedures change.
- Only `/oas` and `/oas/` match; anything else returns 404.
- This site documents usage; `/oas` shows the live API. They complement each other.

## Next Steps

- [Custom Plugins](./custom.md): HTTP middleware, tail and lifecycle hooks
- [bootstrap Options](../reference/bootstrap.md): full configuration
