---
description: "Repository scripts, type checking, and how to run the samples application."
---

# Project scripts and samples

This page covers repository scripts, type checking and the samples app, for development and for running the full example.

## Commands

| Command                           | Action                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `bun install`                     | Install dependencies                                                                      |
| `bun run build`                   | Clear `dist/`, bundle the Node / browser entries, emit `.d.ts`                            |
| `bun run example`                 | Start Docker services → sync schema → generate client → watch and start `samples/main.ts` |
| `bun run test`                    | Full regression: unit tests + sample database/cache check on Docker                       |
| `bun test`                        | Run unit tests only (no Docker)                                                           |
| `bun run docs`                    | Serve the docs site (English `/`, Chinese `/zh/`)                                         |
| `bunx tsc -p tsconfig.types.json` | Type check `src`, `samples`, `test`, `scripts`                                            |

```bash
bun install --frozen-lockfile
bun run build
bun run example
```

## Samples

`samples/` is a complete application that runs on MySQL or PostgreSQL, with Redis or file caching, covering RPC, JWT, middleware, exception filters, SSE, upload, static assets and cron.

`bun run example` starts the MySQL and Redis services from `samples/compose.yaml` automatically (high host ports, so they don't clash with local databases), then pushes the schema, writes the seed data and watches `samples/main.ts`. No database setup or `.env.local` is required. MySQL + Redis is the default; to use PostgreSQL or the file cache, override with environment variables:

```bash
# PostgreSQL + file cache (an empty REDIS_URL selects the file cache)
DATABASE_URL=postgresql://postgres:test_password@127.0.0.1:15433/tsrpc_samples REDIS_URL= bun run example
```

The Docker services stay running after you stop the app with Ctrl+C; use `docker compose -f samples/compose.yaml down` to remove them.

The sample part of `bun run test` starts the MySQL / PostgreSQL / Redis services from compose and runs the sample twice: MySQL + Redis cache and PostgreSQL + file cache. Both scenarios check seeded database data over real HTTP plus cache reads/writes, TTL refresh, locks and session cleanup; the Redis scenario also inspects keys from inside the container. It stops the app processes and removes the containers at the end.

| Address                                 | Description      |
| --------------------------------------- | ---------------- |
| `http://localhost:3000/api`             | RPC endpoint     |
| `http://localhost:3000/oas`             | Runtime API docs |
| `http://localhost:3000/static/ping.txt` | Static assets    |

Layout:

```text
samples/
├── main.ts              # entry: assembles bootstrap
├── controllers.ts       # aggregates controllers
├── client.ts            # typed client via useClient<App>
├── schema.orm           # data model
├── features/            # auth / rbac / demo / cache / cron / sse / upload
├── infra/db.ts          # connection and seed data
├── public/              # static assets
└── compose.yaml         # MySQL / PostgreSQL / Redis for local runs and checks
```

## Build and types

- `scripts/build.ts` externalizes dependencies and their subpaths, so `instanceof`-based libraries such as zod keep one instance; the `/oas` HTML is inlined into the Node entry.
- `tsconfig.json` includes `src` only and emits declarations; it also maps `@ofis/tsrpc` to `./src/index.ts` so `samples/` can resolve the local package under Bun.
- `tsconfig.types.json` extends it with `noEmit` and a wider `rootDir`.
- Run `bun fmt` before committing; formatting follows `bunfig.toml`.

## Notes

::: warning
`bun run example` requires Docker; it fails while starting the compose services if Docker is not installed or running. With an unreachable database, startup fails while pushing the schema or writing seed data.
:::

- The seed account is `lead` / `lead`.
- After editing `schema.orm`, rerun `bun run example` to regenerate the client.

## Next

- [bootstrap options](../reference/bootstrap.md)
- [ORM component](../plugins/orm.md)
