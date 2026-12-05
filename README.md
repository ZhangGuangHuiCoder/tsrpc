<div align="center">

<img src="docs/public/logo.svg" alt="TSRPC logo" width="120" />

# TSRPC

**Decorator-driven, type-safe RPC with Zod, JWT, and SSE.**

[![npm version](https://img.shields.io/npm/v/@ofis/tsrpc.svg)](https://www.npmjs.com/package/@ofis/tsrpc)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A5%2022-brightgreen.svg)](https://nodejs.org)

</div>

## Features

- **Decorator-driven** — `@Query` / `@Mutation` / `@SSE` / `@Raw` declare the procedures; the client infers every parameter and return type
- **Typed input** — Zod schemas live on the server, the client derives the request shape from them
- **Batteries included** — JWT and Session auth, RBAC, SSE streaming, file upload, cache, cron and a runtime `/oas` site
- **Explicit jobs** — `@Job` classes are handed to `bootstrap({ crons })`, so the entry file shows exactly which jobs run

## Documentation

- [Documentation site](docs/) · [中文文档站](docs/zh/)
- [Quick start](docs/guide/index.md) · [中文快速上手](docs/zh/guide/index.md)

## Install

```bash
npm install @ofis/tsrpc
```

Requires Node.js 22+; the repository scripts run on Bun.

## Usage

```ts
import { Controller, Query, bootstrap, useClient, zod } from "@ofis/tsrpc";

@Controller()
class HelloController {
  @Query({ schema: zod.object({ name: zod.string() }) })
  greet(input: { name: string }) {
    return { message: `Hello, ${input.name}` };
  }
}

const app = await bootstrap({
  controllers: { hello: HelloController },
  port: 3000,
});
export type App = typeof app;

const client = useClient<App>({ url: "http://localhost:3000/api" });
console.log(await client.hello.greet.query({ name: "world" }));
// { message: "Hello, world" }
```

A scheduled job is a class — import it and hand it to `bootstrap({ crons })`:

```ts
// src/cron/heartbeat.ts
import { CronExpression, Job, type IJob } from "@ofis/tsrpc";

@Job({ cronTime: CronExpression.EVERY_MINUTE })
export class HeartbeatJob implements IJob {
  async onTick() {
    console.info("heartbeat");
  }
}
```

```ts
// src/main.ts
import { bootstrap } from "@ofis/tsrpc";
import { HeartbeatJob } from "./cron/heartbeat";

const app = await bootstrap({ controllers, crons: [HeartbeatJob] });
```

## By task

| Task                                           | Entry                                                                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Write procedures, validate input, upload files | [Quick start](docs/guide/index.md) · [Input validation](docs/guide/validation.md) · [File upload](docs/guide/upload.md) |
| Read the caller identity, restrict data access | [Auth](docs/auth/index.md) · [RBAC](docs/plugins/rbac.md)                                                               |
| Stream events, handle reconnects               | [SSE](docs/guide/streaming.md)                                                                                          |
| Plug in database, cache and scheduled jobs     | [Plugins](docs/plugins/index.md)                                                                                        |
| Look up options, return values and errors      | [API reference](docs/reference/index.md)                                                                                |
| Run the full application with MySQL            | [Samples](samples/README.md)                                                                                            |

## Development

```bash
bun install
bun run build
```

| Command           | Description                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `bun test`        | Unit tests only (no Docker)                                                               |
| `bun run test`    | Full regression: unit tests + sample database/cache check on Docker                       |
| `bun run example` | Starts Docker services, syncs the schema, generates the client and starts the samples app |
| `bun run docs`    | Serves the docs locally (English `/`, 中文 `/zh/`)                                        |
| `bun run clean`   | Removes build output, formats and type-checks                                             |

The samples application lives in [samples/](samples/README.md); its controllers are listed in the runtime `/oas` site of the running app.
