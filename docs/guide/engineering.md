---
description: Repository scripts, samples application, build and types, caveats.
---

# Scripts & Samples

- This page covers repository scripts, type checking and the samples app, for development and for running the full example.

## Commands

| Command                           | Action                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `bun install`                     | Install dependencies                                                           |
| `bun run build`                   | Clear `dist/`, bundle the Node / browser entries, emit `.d.ts`                 |
| `bun run example`                 | Start PostgreSQL 16 → sync schema → generate client → watch `samples/main.ts`  |
| `bun run test`                    | Full regression: unit tests + sample database/cache check on Docker PostgreSQL |
| `bun test`                        | Run unit tests only (no Docker)                                                |
| `bun run docs`                    | Serve the docs site (English `/`, Chinese `/zh/`)                              |
| `bunx tsc -p tsconfig.types.json` | Type check `src`, `samples`, `test`, `scripts`                                 |

```bash
bun install --frozen-lockfile
bun run build
bun run example
```

## Samples

- `samples/` is a complete application backed by PostgreSQL 16 with file caching by default (Redis caching can be enabled via `REDIS_URL`).
- Coverage: RPC, JWT, middleware, exception filters, SSE, upload, static assets and cron.
- `bun run example` starts PostgreSQL 16 from `samples/compose.yaml` automatically (a high host port, so it doesn't clash with local databases), then pushes the schema, writes the seed data and watches `samples/main.ts`.
- No database setup or `.env.local` is required.
- To enable Redis caching, pass `REDIS_URL`:

```bash
REDIS_URL=redis://127.0.0.1:6379 bun run example
```

- **PostgreSQL container after Ctrl+C**: stays running; remove with `docker compose -f samples/compose.yaml down`
- The sample part of `bun run test` starts PostgreSQL 16 from compose and checks seeded database data over real HTTP plus cache reads/writes, TTL refresh, locks and session cleanup.
- It stops the app process and removes the container at the end.

| Address                                 | Resource         |
| --------------------------------------- | ---------------- |
| `http://localhost:3000/api`             | RPC endpoint     |
| `http://localhost:3000/oas`             | Runtime API docs |
| `http://localhost:3000/static/ping.txt` | Static assets    |

```text
samples/
├── main.ts              # entry: assembles bootstrap
├── controllers.ts       # aggregates controllers
├── client.ts            # typed client via useClient<App>
├── schema.orm           # data model
├── features/            # auth / rbac / demo / cache / cron / sse / upload
├── infra/db.ts          # connection and seed data
├── public/              # static assets
└── compose.yaml         # PostgreSQL 16 for local runs and checks
```

## Build and Types

- `scripts/build.ts` externalizes dependencies and their subpaths, so `instanceof`-based libraries such as zod keep one instance; the `/oas` HTML is inlined into the Node entry.
- `tsconfig.json` includes `src` only and emits declarations; it also maps `@ofis/tsrpc` to `./src/index.ts` so `samples/` can resolve the local package under Bun.
- `tsconfig.types.json` extends it with `noEmit` and a wider `rootDir`.
- Run `bun fmt` before committing; formatting follows `bunfig.toml`.

## Caveats

::: warning Docker and database requirements

- `bun run example` requires Docker; it fails while starting the compose services if Docker is not installed or running.
- With an unreachable database, startup fails while pushing the schema or writing seed data.

:::

- The seed account is `lead` / `lead`.
- After editing `schema.orm`, rerun `bun run example` to regenerate the client.

## Next Steps

- [bootstrap Options](../reference/bootstrap.md): full configuration
- [Database](../plugins/orm.md): ORM component
