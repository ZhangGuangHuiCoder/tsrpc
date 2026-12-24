/**
 * Full regression: unit tests, then the sample app against the real PostgreSQL 16 service.
 * Starts PostgreSQL from samples/compose.yaml and verifies the database and file cache
 * through the same HTTP procedures a user of the sample would call.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { resolve } from "node:path";

import { push } from "@ofis/tsorm/migrations";

import type { App } from "../samples/main.ts";
import { useClient } from "../src/client/index.js";
import { generateOrmClient } from "../src/plugins/orm/index.js";
import { cli, run } from "./lib.js";

const root = resolve(import.meta.dirname, "..");
const samples = resolve(root, "samples");
const compose = "samples/compose.yaml";

/** High host port: the sample must not clash with databases already running on the machine. */
const database = "postgresql://postgres@127.0.0.1:15433/demo";
const port = 43100;

/** Start one app process with the sample's environment; keep its output tagged for diagnosis. */
type AppProcess = ChildProcessByStdio<null, Readable, Readable>;
type StartedApp = { child: AppProcess; output: () => string };

function startApp(): StartedApp {
  const env = { ...process.env };
  delete env.REDIS_URL;
  Object.assign(env, {
    DATABASE_URL: database,
    PORT: String(port),
    JWT_SECRET: "samples-check-secret",
  });
  const child = spawn(process.execPath, ["run", "main.ts"], { cwd: samples, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      for (const line of chunk.toString().trimEnd().split("\n")) console.log(`  [pgsql+file] ${line}`);
    });
  }
  return { child, output: () => output };
}

/** Stop the app even when a check throws; never leave a listener behind. */
async function stopApp(child: AppProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  child.kill("SIGTERM");
  await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 5000))]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

/** Wait for the app's own ready marker: all plugins and seed data are ready before probes run. */
async function waitReady(app: StartedApp): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (app.child.exitCode !== null) throw new Error(`Sample app exited before becoming ready (code ${app.child.exitCode})`);
    if (app.output().includes("Samples app ready")) {
      const res = await fetch(`http://127.0.0.1:${port}/static/ping.txt`);
      if (res.ok) return;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error("Sample app did not become ready within 30s");
}

/** Database checks: JWT login + RBAC seed data actually read back from PostgreSQL. */
async function checkDatabase(client: ReturnType<typeof useClient<App>>): Promise<void> {
  const { token } = await client.auth.login.mutate({ name: "lead", password: "lead" });
  assert.ok(token, "login must return a token");
  assert.equal((await client.auth.verify.query()).sub, "1");

  const names = (await client.rbac.groups.query()).map((group) => group.id);
  for (const group of ["admin", "editor", "viewer"]) assert.ok(names.includes(group), `missing seeded group ${group}`);

  const permissions = await client.rbac.permissions.query({});
  assert.ok(
    permissions.some((grant) => grant.action === "post:write"),
    "admin must inherit post:write",
  );
  assert.equal((await client.rbac.can.query({ action: "post:write" })).can, true);
  assert.deepEqual(await client.rbac.scope.query({ action: "post:read" }), {}, "admin scope must be unrestricted");
}

/** Cache checks: facade read/write/lock plus the session that rides on the global store. */
async function checkCache(client: ReturnType<typeof useClient<App>>): Promise<void> {
  assert.equal((await client.cache.driver.query()).store, "file");

  const key = `sample-check-${Date.now()}-${process.pid}`;
  assert.deepEqual(await client.cache.get.query({ key }), { key, value: null });
  await client.cache.set.mutate({ key, value: "cached", ttl: 60 });
  assert.deepEqual(await client.cache.get.query({ key }), { key, value: "cached" });
  await client.cache.touch.mutate({ key, ttl: 120 });
  assert.equal((await client.cache.lock.mutate({ key, ttl: 60 })).acquired, true);
  assert.equal((await client.cache.lock.mutate({ key, ttl: 60 })).acquired, false);
  await client.cache.delete.mutate({ key });
  assert.deepEqual(await client.cache.get.query({ key }), { key, value: null });
  assert.equal((await client.cache.lock.mutate({ key, ttl: 60 })).acquired, true, "delete must also release the lock");
  await client.cache.delete.mutate({ key });

  const session = await client.auth.session.query();
  assert.ok(Object.keys(session).length > 0, "login must write a session into the cache");
  await client.auth.logout.mutate();
  await assert.rejects(client.auth.verify.query(), "logout must clear the client token");
}

/** Reset the schema, boot the app, verify database + cache, then release the app. */
async function checkSample(): Promise<void> {
  console.log("\n=== pgsql+file ===");
  await push({ url: database, schema: "samples/schema.orm", cwd: root, reset: true, force: true, log: () => undefined });
  const client = useClient<App>({ url: `http://127.0.0.1:${port}/api`, timeout: 10_000 });
  const app = startApp();
  try {
    await waitReady(app);
    await checkDatabase(client);
    await checkCache(client);
    console.log(`  ✓ database and cache verified`);
  } catch (error) {
    await run("docker", ["compose", "-f", compose, "logs", "--tail", "40", "--no-color"]).catch(() => undefined);
    throw error;
  } finally {
    await stopApp(app.child);
  }
}

/** Full regression: unit tests first, then the sample check on Docker PostgreSQL. */
async function test(args: string[]): Promise<void> {
  const keep = args.includes("--keep");
  await run("bun", ["test", ...args.filter((arg) => arg !== "--keep")]);

  await run("docker", ["compose", "-f", compose, "up", "-d", "--wait"]);
  try {
    console.log("Generating the sample ORM client...");
    await generateOrmClient({ schema: "samples/schema.orm", out: "samples/generated/client.ts" });
    await checkSample();
    console.log("\nAll sample database and cache checks passed.");
  } finally {
    if (keep) console.log("Docker services left running (--keep).");
    else await run("docker", ["compose", "-f", compose, "down"]);
  }
}

await cli(import.meta, test);
