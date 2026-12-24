---
description: Installation, TypeScript configuration, server and client setup, verification, project layout.
---

# Quick Start

- This guide creates a running service from scratch and calls the first procedure.

## Requirements

- Node.js ≥ 22, or Bun ≥ 1.4.
- TypeScript 5+ with TC39 standard decorators: set `target` to `ES2022` or later and keep `experimentalDecorators` **off**.
- One app per process; `controllers` is required.
- Full option list: [bootstrap options](../reference/bootstrap.md).

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "preserve",
    "moduleResolution": "bundler",
    "strict": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

## Install

::: code-group

```bash [npm]
npm install @ofis/tsrpc
```

```bash [pnpm]
pnpm add @ofis/tsrpc
```

```bash [yarn]
yarn add @ofis/tsrpc
```

```bash [bun]
bun add @ofis/tsrpc
```

:::

## Create the Server

```ts
// server.ts
import { Controller, Mutation, Query, bootstrap, zod } from "@ofis/tsrpc";

@Controller()
class HelloController {
  @Query({ schema: zod.object({ name: zod.string() }) })
  greet(input: { name: string }) {
    return { message: `Hello, ${input.name}` };
  }

  @Mutation()
  ping() {
    return { ok: true };
  }
}

const app = await bootstrap({
  controllers: { hello: HelloController },
  port: 3000,
});

export type App = typeof app;
```

- `@Controller()` marks the controller; its key in `controllers` is the procedure prefix.
- `@Query` / `@Mutation` declare procedures, and `schema` validates the input.
- `bootstrap` returns the app and starts serving on the call.

## Create the Client

```ts
// client.ts
import { useClient } from "@ofis/tsrpc";

import type { App } from "./server";

const client = useClient<App>({ url: "http://localhost:3000/api" });

await client.hello.greet.query({ name: "world" }); // { message: "Hello, world" }
await client.hello.ping.mutate(); // { ok: true }
```

- `useClient<App>` infers every procedure signature from the server type.
- `url` must match the server `endpoint` (default `/api`).

## Verify

```bash
curl -X POST http://localhost:3000/api/hello/greet \
  -H 'content-type: application/json' \
  -d '{"name":"world"}'
```

- **`{"message":"Hello, world"}`**: confirms routing, validation and serialization.

## Project Layout

| Scale             | Layout                   |
| ----------------- | ------------------------ |
| Single controller | flat                     |
| Growing app       | split by feature (below) |

```text
src/
├── main.ts              # bootstrap entry
├── controllers/
│   ├── index.ts         # aggregates all controllers
│   └── hello.ts
├── middlewares/         # RPC middleware
├── filters/             # exception filters
└── generated/           # generated ORM client
```

## Next Steps

- [Concepts](./concepts.md): decorators, routing and the request pipeline
- [Typed Client](./client.md): proxy calls and options
- [Input Validation](./validation.md): Zod schemas and argument restoration
