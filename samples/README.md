# Samples

A complete application example backed by MySQL / PostgreSQL, with Redis or file caching, covering RPC, JWT, middleware, exception filters, SSE, file upload, static assets and scheduled jobs.

## Quick start

Run the commands from the repository root. `bun run example` starts the MySQL and Redis services from `samples/compose.yaml` automatically (high host ports, so they don't clash with local databases), pushes the schema, writes the seed data and watches `samples/main.ts`. No database setup or `.env.local` is required.

```bash
bun install --frozen-lockfile
bun run build
bun run example
```

MySQL + Redis is the default. To run against PostgreSQL or the file cache, pass `DATABASE_URL` / `REDIS_URL` as environment variables (set `REDIS_URL=` empty for the file cache). Stopping the app with Ctrl+C leaves the Docker services running; use `docker compose -f samples/compose.yaml down` to remove them.

## Automated Docker check

`bun run test` runs the full regression: `bun test` first, then the sample check below. That check starts the same compose services, regenerates the client and runs two scenarios against the real HTTP app: MySQL + Redis cache and PostgreSQL + file cache. Each scenario verifies login/RBAC data read back from the database and cache reads, writes, TTL refresh, distributed locks and session cleanup. The Redis scenario additionally checks the stored keys from inside the container. App processes and containers are removed at the end.

```bash
bun run test
```

Default endpoints:

- API: <http://localhost:3000/api>
- Documentation site: <http://localhost:3000/oas>
- Static assets: <http://localhost:3000/static/ping.txt>

## Project layout

```text
samples/
├── main.ts              # Entry point
├── schema.orm           # User and RBAC table definitions
├── client.ts            # Typed client built with useClient<App>
├── controllers.ts       # Aggregates every controller (also fixes the docs group order)
├── features/
│   ├── auth/            # Auth: sign-in / verify / session / sign-out
│   ├── rbac/            # RBAC: groups, grants and data scopes
│   ├── demo/            # Demo: middleware + exception filter
│   ├── cron/            # Cron: list / trigger / pause / resume / register / remove
│   ├── sse/             # SSE: heartbeat stream
│   └── upload/          # Files: upload + @Raw download
├── features/cache/      # Cache facade: set / get / touch / delete / lock
├── infra/db.ts          # Database connection and seed data
├── public/              # Static assets
└── compose.yaml         # MySQL / PostgreSQL / Redis for local runs and checks
```

## Procedures

The docs site groups the procedures by controller tag, in the order the controllers are registered in `controllers.ts`.

| Group | Procedure                          | Description                           |
| ----- | ---------------------------------- | ------------------------------------- |
| Auth  | `auth.login`                       | Sign in (demo credentials: lead/lead) |
| Auth  | `auth.verify`                      | Verify token                          |
| Auth  | `auth.session`                     | Session                               |
| Auth  | `auth.logout`                      | Sign out                              |
| RBAC  | `rbac.groups`                      | List groups                           |
| RBAC  | `rbac.permissions`                 | User permissions                      |
| RBAC  | `rbac.can`                         | Check permission                      |
| RBAC  | `rbac.scope`                       | Query scope                           |
| RBAC  | `rbac.grant`                       | Grant permission                      |
| Demo  | `demo.ping`                        | Health check                          |
| Demo  | `demo.echo`                        | Echo message                          |
| Demo  | `demo.boom`                        | Trigger an error                      |
| Cache | `cache.driver`                     | Active cache driver (file or redis)   |
| Cache | `cache.set` / `cache.get`          | Write / read a cache entry            |
| Cache | `cache.touch` / `cache.delete`     | Refresh TTL / delete entry and lock   |
| Cache | `cache.lock`                       | Try a distributed lock                |
| Cron  | `cron.list`                        | List jobs                             |
| Cron  | `cron.status`                      | Job status                            |
| Cron  | `cron.trigger`                     | Trigger now                           |
| Cron  | `cron.pause` / `cron.resume`       | Pause / Resume                        |
| Cron  | `cron.pauseAll` / `cron.resumeAll` | Pause all / Resume all                |
| Cron  | `cron.register` / `cron.remove`    | Register job / Remove job             |
| SSE   | `sse.heartbeat`                    | Heartbeat stream                      |
| Files | `upload.file`                      | Upload file                           |
| Files | `upload.logo`                      | Download logo                         |

Every procedure except `auth.login`, `auth.verify` and `upload.logo` requires an `Authorization: Bearer <token>` header.

## Cron control demo

The `cron.*` procedures drive the cron service at runtime through `Cron`. The scheduled jobs of this app are handed over explicitly: `main.ts` imports the classes from `features/cron/heartbeat.ts` and `features/cron/jobs.ts` and passes them to `bootstrap({ crons: [...] })`. `cron.register` creates one more job on the fly.

```ts
import { createClient } from "./client";

const client = createClient();
// The client stores the token returned by the sign-in response automatically
await client.auth.login.mutate({ name: "lead", password: "lead" });

await client.cron.list.query(); // List jobs
await client.cron.register.mutate({ name: "AdHocJob", cronTime: "*/30 * * * * *" }); // Register job: enters the schedule immediately
await client.cron.trigger.mutate({ name: "TickerJob" }); // Trigger now: run it once, right away
await client.cron.pause.mutate({ name: "TickerJob" }); // Pause: stop scheduling
await client.cron.resume.mutate({ name: "TickerJob" }); // Resume
await client.cron.remove.mutate({ name: "TickerJob" }); // Remove job: destroy it
```

The demo jobs live in `features/cron/jobs.ts` and are registered through `bootstrap({ crons })`:

| Job              | Schedule         | Notes                                                                        |
| ---------------- | ---------------- | ---------------------------------------------------------------------------- |
| `TickerJob`      | every 10 seconds | Makes pause / resume / trigger visible                                       |
| `DailyReportJob` | midnight         | `lockTtl: 3600`; cross-machine deployments need Redis                        |
| `CleanupJob`     | —                | `start: false`, so it never enters the schedule and only runs when triggered |

A removed job keeps its name reserved for the lifetime of the process, so `cron.register` answers 409 for a job that was removed earlier.

## Configuration

| Environment variable | Default      | Description                                                |
| -------------------- | ------------ | ---------------------------------------------------------- |
| `PORT`               | `3000`       | HTTP port                                                  |
| `JWT_SECRET`         | sample value | Must be replaced in production                             |
| `OAS_PASSWORD`       | unset        | When set, `/oas` requires Basic Auth                       |
| `DATABASE_URL`       | unset        | MySQL or PostgreSQL URL; ORM plugin reads it automatically |
| `REDIS_URL`          | unset        | When present, the global cache uses Redis; otherwise file  |
