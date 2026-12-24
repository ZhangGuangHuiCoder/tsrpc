/**
 * Samples entry point: assembles configuration, data source, lifecycle hooks, and middleware.
 * Environment variables may be set in samples/.env.local (loaded automatically by Bun).
 *   bun run example    (start Docker → sync schema → generate client → watch samples/main.ts)
 */

import { bootstrap } from "@ofis/tsrpc";

import controllers, { authGuard, globalTrace, AllCatchErrorHandler } from "./controllers";
import { HeartbeatJob } from "./features/cron/heartbeat";
import { CleanupJob, DailyReportJob, TickerJob } from "./features/cron/jobs";
import { ormOptions, databaseLabel, seedDatabase } from "./infra/db";

const port = Number(process.env.PORT ?? 3000);
const jwtSecret = process.env.JWT_SECRET ?? "samples-only-secret-change-me-please";
const oasPassword = process.env.OAS_PASSWORD?.trim() || undefined;

console.info(`📦 Data source: ${databaseLabel()}`);

const app = await bootstrap({
  controllers,

  // Global RPC middleware
  middlewares: [authGuard],

  // Global exception filter
  filters: [AllCatchErrorHandler],

  port,
  jwt: { secret: jwtSecret, expiresIn: "7d" },
  cors: { origin: "*" },

  // API documentation site: /oas
  oas: oasPassword ? { password: oasPassword } : {},

  // Static assets: samples/public → /static
  static: {
    root: new URL("./public", import.meta.url).pathname,
    prefix: "/static",
  },

  // ORM: the connection string is read from DATABASE_URL automatically
  orm: ormOptions,

  // Scheduled jobs: the @Job classes are imported and handed over explicitly
  crons: [HeartbeatJob, TickerJob, DailyReportJob, CleanupJob],

  // Startup hook: seed data is written once the ORM is ready
  async onStart() {
    await seedDatabase();
    console.info("✨ Samples app ready");
  },

  onStop() {
    console.info("👋 Samples app shutting down");
  },

  // HTTP-layer plugin middleware
  plugins: [{ name: "trace", middleware: globalTrace }],
});

/** Lets useClient<App> infer all procedure signatures */
export type App = typeof app;
