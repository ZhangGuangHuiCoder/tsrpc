/** Plugins: cron expressions, static assets, the file cache, and OAS generation */
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mutation, Raw, SSE, Controller } from "../src/core/metadata.ts";
import { z } from "zod";

import { CronParser } from "../src/plugins/cron/expression.ts";
import { StaticService } from "../src/plugins/static/service.ts";
import { FileCache } from "../src/plugins/cache/file.ts";
import { createOpenApiDocument } from "../src/plugins/oas/openapi.ts";
import type { DbClient } from "../src/plugins/orm/index.ts";

let dir: string;

/** TS 6's Request type does not accept a URL object, so convert to a string uniformly */
const req = (url: URL, init?: RequestInit) => new Request(url.toString(), init);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "tsrpc-plugins-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("CronParser", () => {
  test("Six fields: every minute / specific hour / fires on Sunday", () => {
    const everyMinute = new CronParser("0 * * * * *").next()!;
    expect(everyMinute.getSeconds()).toBe(0);

    const noon = new CronParser("0 0 12 * * *").next()!;
    expect(noon.getHours()).toBe(12);
    expect(noon.getMinutes()).toBe(0);
    expect(noon.getSeconds()).toBe(0);

    const sunday = new CronParser("0 0 0 * * 0").next()!;
    expect(sunday.getDay()).toBe(0);
    expect(sunday.getHours()).toBe(0);

    // Both 7 and 0 mean Sunday
    expect(new CronParser("0 0 0 * * 7").next()!.getDay()).toBe(0);
  });

  test("Steps / ranges / lists / Vixie 5/10", () => {
    const step = new CronParser("*/5 * * * * *").next()!;
    expect(step.getSeconds() % 5).toBe(0);

    const range = new CronParser("10-20 * * * * *").next()!;
    expect(range.getSeconds()).toBeGreaterThanOrEqual(10);
    expect(range.getSeconds()).toBeLessThanOrEqual(20);

    const list = new CronParser("0,15,30,45 * * * * *").next()!;
    expect([0, 15, 30, 45]).toContain(list.getSeconds());

    const vixie = new CronParser("5/10 * * * * *").next()!;
    expect([5, 15, 25, 35, 45, 55]).toContain(vixie.getSeconds());
  });

  test("Invalid expressions throw", () => {
    for (const bad of ["* * * * *", "60 * * * * *", "*/0 * * * * *", "a * * * * *", "0-10-20 * * * * *", "1/2/3 * * * * *", "0 0 0 32 * *"]) {
      expect(() => new CronParser(bad)).toThrow();
    }
  });

  test("Expression with no future fire time returns null from next()", () => {
    // Feb 30 does not exist
    expect(new CronParser("0 0 0 30 2 *").next()).toBeNull();
  });
});

describe("StaticService", () => {
  let root: string;
  let service: StaticService;
  beforeAll(() => {
    root = join(dir, "static-root");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(dir, "secret.txt"), "TOP-SECRET");
    writeFileSync(join(root, "a.txt"), "0123456789");
    writeFileSync(join(root, ".hidden"), "hidden");
    service = new StaticService({ root, prefix: "/static" });
  });

  test("Served file returns ETag / Cache-Control / Range", async () => {
    const url = new URL("http://localhost/static/a.txt");
    const res = (await service.serve(req(url), url))!;
    expect(res).not.toBeNull();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("0123456789");
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const etag = res.headers.get("ETag")!;
    expect(etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(res.headers.get("Cache-Control")).toBe("no-cache");
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");

    const fresh = await service.serve(req(url, { headers: { "If-None-Match": etag } }), url);
    expect(fresh!.status).toBe(304);
    expect(await fresh!.text()).toBe("");

    const rangedUrl = new URL("http://localhost/static/a.txt");
    const ranged = await service.serve(req(rangedUrl, { headers: { Range: "bytes=0-3" } }), rangedUrl);
    expect(ranged!.status).toBe(206);
    expect(ranged!.headers.get("Content-Range")).toBe("bytes 0-3/10");
    expect(await ranged!.text()).toBe("0123");

    const badRangeUrl = new URL("http://localhost/static/a.txt");
    const badRange = await service.serve(req(badRangeUrl, { headers: { Range: "bytes=100-200" } }), badRangeUrl);
    expect(badRange!.status).toBe(416);
  });

  test("Path traversal and dotfiles rejected", async () => {
    const traversalUrl = new URL("http://localhost/static/%2e%2e%2fsecret.txt");
    expect(await service.serve(req(traversalUrl), traversalUrl)).toBeNull();

    const dotUrl = new URL("http://localhost/static/.hidden");
    expect(await service.serve(req(dotUrl), dotUrl)).toBeNull();

    const missUrl = new URL("http://localhost/static/no-such-file");
    expect(await service.serve(req(missUrl), missUrl)).toBeNull();

    const postUrl = new URL("http://localhost/static/a.txt");
    expect(await service.serve(req(postUrl, { method: "POST" }), postUrl)).toBeNull();
  });

  test("If-Modified-Since compared by second precision: still 304 when mtime carries sub-second", async () => {
    const file = join(root, "ms.txt");
    writeFileSync(file, "abc");
    // Last-Modified only has second resolution, so force a sub-second mtime to cover the rounding
    const mtime = new Date(Math.floor(Date.now() / 1000) * 1000 + 500);
    utimesSync(file, mtime, mtime);
    const url = new URL("http://localhost/static/ms.txt");
    const res = await service.serve(req(url, { headers: { "If-Modified-Since": mtime.toUTCString() } }), url);
    expect(res!.status).toBe(304);
    expect(await res!.text()).toBe("");
  });

  test("HEAD has no body; cache:false disables cache negotiation", async () => {
    const headUrl = new URL("http://localhost/static/a.txt");
    const head = await service.serve(req(headUrl, { method: "HEAD" }), headUrl);
    expect(head!.status).toBe(200);
    expect(await head!.text()).toBe("");

    const noCache = new StaticService({
      root,
      prefix: "/static",
      cache: false,
    });
    const noCacheUrl = new URL("http://localhost/static/a.txt");
    const res = (await noCache.serve(req(noCacheUrl), noCacheUrl))!;
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("ETag")).toBeNull();
  });
});

describe("FileCache", () => {
  test("Valid locks on the same key preserved while reading expired data", async () => {
    const cache = new FileCache(join(dir, "cache-expiry"));
    try {
      await cache.set("key", "value", 60);
      expect(await cache.tryAcquireLock("key", 60)).toBe(true);
      await cache.touch("key", -60);
      expect(await cache.get("key")).toBeUndefined();
      expect(await cache.tryAcquireLock("key", 60)).toBe(false);
    } finally {
      await cache.close();
    }
  });

  test("Basic CRUD, TTL=0 deletes, locks, and long-key digest", async () => {
    const cache = new FileCache<Record<string, unknown>>(join(dir, "cache"));
    try {
      expect(await cache.get("k")).toBeUndefined();
      await cache.set("k", { a: 1 }, 60);
      expect(await cache.get("k")).toEqual({ a: 1 });
      await cache.touch("k", 60);
      expect(await cache.get("k")).toEqual({ a: 1 });
      await cache.set("k", { a: 2 }, 0);
      expect(await cache.get("k")).toBeUndefined();

      const longKey = "x".repeat(200);
      await cache.set(longKey, { ok: true }, 60);
      expect(await cache.get(longKey)).toEqual({ ok: true });

      expect(await cache.tryAcquireLock("lock", 60)).toBe(true);
      expect(await cache.tryAcquireLock("lock", 60)).toBe(false);
      await cache.delete("lock");
      expect(await cache.tryAcquireLock("lock", 60)).toBe(true);
      await cache.delete("lock");
    } finally {
      await cache.close();
    }
  });
});

describe("Cache store selection", () => {
  const originalRedisUrl = process.env.REDIS_URL;
  const redisUrl = "redis://127.0.0.1:6379";

  /** Stand-in for the Redis driver: verifies the selected constructor without opening a real connection */
  class FakeRedisCache {
    constructor(readonly url: string) {}
    async get() {
      return undefined;
    }
    async set() {}
    async touch() {}
    async delete() {}
    async tryAcquireLock() {
      return false;
    }
    async close() {}
  }

  let cacheModule: typeof import("../src/plugins/cache/index.ts");

  beforeAll(async () => {
    mock.module("../src/plugins/cache/redis.ts", () => ({ RedisCache: FakeRedisCache }));
    cacheModule = await import("../src/plugins/cache/index.ts");
  });

  afterEach(async () => {
    await cacheModule.closeCache();
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
    cacheModule.configureCache();
  });

  afterAll(() => {
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
    mock.restore();
  });

  test("No REDIS_URL: global store defaults to file", () => {
    delete process.env.REDIS_URL;
    cacheModule.configureCache();
    expect(cacheModule.useCache()).toBeInstanceOf(FileCache);
  });

  test("REDIS_URL present: global store defaults to redis", () => {
    process.env.REDIS_URL = redisUrl;
    cacheModule.configureCache();
    expect(cacheModule.useCache()).toBeInstanceOf(FakeRedisCache);
  });

  test("Explicit store:file overrides REDIS_URL", () => {
    process.env.REDIS_URL = redisUrl;
    cacheModule.configureCache({ store: "file" });
    expect(cacheModule.useCache()).toBeInstanceOf(FileCache);
  });

  test("Explicit redisUrl selects redis without REDIS_URL", () => {
    delete process.env.REDIS_URL;
    cacheModule.configureCache({ redisUrl });
    expect(cacheModule.useCache()).toBeInstanceOf(FakeRedisCache);
  });

  test("Explicit store:redis uses REDIS_URL when redisUrl is omitted", () => {
    process.env.REDIS_URL = redisUrl;
    cacheModule.configureCache({ store: "redis" });
    expect(cacheModule.useCache()).toBeInstanceOf(FakeRedisCache);
  });
});

describe("OpenAPI generation", () => {
  @Controller({ tag: "Example" })
  class OasDemo {
    @Mutation({ schema: z.object({ a: z.number() }), summary: "add" })
    add(a: number) {
      return a;
    }

    @SSE({ schema: z.object({ topic: z.string() }) })
    stream(topic: string) {
      return topic;
    }

    @Raw()
    file() {
      return new Response("x");
    }
  }

  test("Paths / methods / tags / x-tsrpc-kind are correct", () => {
    const doc = createOpenApiDocument({ demo: OasDemo }, "/api", {
      title: "T",
      version: "1",
      description: "d",
    });
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toEqual({ title: "T", version: "1", description: "d" });
    expect(doc.tags).toEqual([{ name: "Example" }]);
    expect(Object.keys(doc.paths)).toEqual(["/api/demo/add", "/api/demo/stream", "/api/demo/file"]);
    const add = doc.paths["/api/demo/add"]!.post!;
    expect(add.operationId).toBe("demo.add");
    expect(add.summary).toBe("add");
    expect(add["x-tsrpc-kind"]).toBe("mutation");
    expect(add.requestBody!.content["application/json"]).toBeDefined();
    expect(doc.paths["/api/demo/stream"]!.get!["x-tsrpc-kind"]).toBe("sse");
    expect(doc.paths["/api/demo/file"]!.get!["x-tsrpc-kind"]).toBe("raw");
  });

  test("Switches to multipart/form-data when File field present", () => {
    class Upload {
      @Mutation({ schema: z.object({ file: z.instanceof(File) }) })
      upload(file: File) {
        return file;
      }
    }
    const doc = createOpenApiDocument({ upload: Upload }, "/api", {
      title: "T",
      version: "1",
      description: "d",
    });
    const op = doc.paths["/api/upload/upload"]!.post!;
    expect(op.requestBody!.content["multipart/form-data"]).toBeDefined();
    expect(op.requestBody!.content["application/json"]).toBeUndefined();
  });
});

describe("CronService registration (does not start the timer)", () => {
  test("@Job validation, deduplication, and destroy", async () => {
    const { Job, CronService } = await import("../src/plugins/cron/index.ts");

    @Job({ cronTime: "* * * * * *" })
    class Tick {
      onTick() {}
    }
    const service = new CronService([Tick]);
    expect(() => new CronService([Tick, Tick])).toThrow("Duplicate job name");
    await expect(service.destroy()).resolves.toBeUndefined();

    class MissingJob {
      onTick() {}
    }
    expect(() => new CronService([MissingJob])).toThrow("missing @Job()");

    @Job({ cronTime: "only-five-fields" })
    class BadCron {
      onTick() {}
    }
    expect(() => new CronService([BadCron])).toThrow("Invalid cron expression");

    @Job({} as unknown as { cronTime: string })
    class MissingCronTime {
      onTick() {}
    }
    expect(() => new CronService([MissingCronTime])).toThrow("missing cronTime");

    @Job({ cronTime: "* * * * * *", start: "yes" as unknown as boolean })
    class BadStart {
      onTick() {}
    }
    expect(() => new CronService([BadStart])).toThrow("Invalid start");

    @Job({ cronTime: "* * * * * *", runOnInit: 1 as unknown as boolean })
    class BadRunOnInit {
      onTick() {}
    }
    expect(() => new CronService([BadRunOnInit])).toThrow("Invalid runOnInit");

    @Job({ cronTime: "* * * * * *", lockTtl: 0 })
    class BadLockTtl {
      onTick() {}
    }
    expect(() => new CronService([BadLockTtl])).toThrow("Invalid lockTtl");
  });

  test("Job options: cronTime, start and runOnInit", async () => {
    const { Job, CronService } = await import("../src/plugins/cron/index.ts");

    @Job({ cronTime: "0 0 3 * * *" })
    class CronJob {
      onTick() {}
    }
    @Job({ cronTime: "0 0 4 * * *", start: false })
    class NotStartedJob {
      onTick() {}
    }
    @Job({ cronTime: "0 0 5 * * *", runOnInit: true })
    class InitJob {
      onTick() {}
    }

    const service = new CronService([CronJob, NotStartedJob, InitJob]);
    expect(service.get("CronJob").status().cronTime).toBe("0 0 3 * * *");
    // Nothing is scheduled before the service starts
    expect(service.get("CronJob").status().nextRun).toBeNull();

    service.start();
    expect(service.get("CronJob").status().state).toBe("idle");
    expect(service.get("CronJob").status().nextRun).toBeInstanceOf(Date);
    // start: false stays registered but never starts
    expect(service.get("NotStartedJob").status().state).toBe("stopped");
    // runOnInit runs the task once at startup and then enters the schedule
    expect(service.get("InitJob").status().state).toBe("idle");
    expect(service.list()).toHaveLength(3);

    await service.destroy();
  });
});

describe("Cron plugin registration", () => {
  test("The job classes handed over to the plugin are registered", async () => {
    const { Job, cron, Cron } = await import("../src/plugins/cron/index.ts");

    @Job({ cronTime: "0 0 3 * * *" })
    class PluginJob {
      onTick() {}
    }

    const plugin = cron([PluginJob]);
    expect(plugin.name).toBe("cron");
    expect(Cron.list().map((job) => job.name)).toEqual(["PluginJob"]);

    plugin.onStart?.();
    expect(Cron.get("PluginJob").status().state).toBe("idle");

    await plugin.onStop?.();
    expect(() => Cron.list()).toThrow();
  });
});

describe("RbacService (in-memory mock DB, no external deps)", () => {
  type Row = Record<string, unknown> & { id: number };

  function mockDb() {
    const rows: Row[] = [];
    let seq = 1;
    const match = (row: Row, where: Record<string, unknown>) =>
      Object.entries(where).every(([key, expected]) => {
        const actual = row[key];
        if (expected && typeof expected === "object" && "in" in expected && Array.isArray((expected as { in: unknown[] }).in)) return (expected as { in: unknown[] }).in.some((v) => String(v) === String(actual));
        if (expected && typeof expected === "object" && "gte" in expected) return typeof actual === "number" && typeof expected.gte === "number" && actual >= expected.gte;
        if (expected && typeof expected === "object" && "not" in expected) return actual !== (expected as { not: unknown }).not;
        return actual === expected;
      });
    return {
      rbac: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => match(row, where)) ?? null,
        findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => match(row, where)),
        create: async ({ data }: { data: Record<string, unknown> }) => {
          rows.push({ id: seq++, ...data });
        },
        update: async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
          Object.assign(
            rows.find((row) => row.id === where.id)!,
            data,
          );
        },
        deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i]!, where)) rows.splice(i, 1);
          return { count: before - rows.length };
        },
      },
      user: {
        findUnique: async () => ({ id: 7, score: 200 }),
      },
    };
  }

  /** The mock implements only part of the ORM client; the public contract asks for the whole client, so the test double is cast explicitly */
  function asClient(db: unknown): DbClient {
    return db as DbClient;
  }

  test("Multi-parent groups share ancestors, overlapping scopes query group directory once, revoke narrows scope immediately", async () => {
    const { useRbac } = await import("../src/plugins/rbac");
    const db = mockDb();
    const rbac = useRbac(asClient(db), "user").domain("tenant-a");
    for (const [id, level] of [
      ["top", 2],
      ["left", 4],
      ["right", 6],
      ["leaf", 8],
    ] as const)
      await rbac.addGroup(id, level);
    await rbac.addParent("leaf", "left");
    await rbac.addParent("leaf", "right");
    await rbac.addParent("left", "top");
    await rbac.addParent("right", "top");
    await rbac.join(7, "leaf");
    await rbac.grant("top", "read", 0);
    await rbac.grant("left", "read", 6);
    await rbac.grant("right", "read", 4, "user.score > 100");
    expect(new Set(await rbac.groupsOf(7))).toEqual(new Set(["leaf", "left", "right", "top"]));
    const queries: unknown[] = [];
    const find = db.rbac.findMany;
    db.rbac.findMany = (args) => {
      queries.push(args.where.type);
      return find(args);
    };
    expect(await rbac.where(7, "read")).toEqual({
      OR: [{ creatorId: 7 }, { groupId: { in: ["left", "right", "leaf"] } }],
    });
    expect(queries.filter((type) => type === "group")).toHaveLength(1);
    await rbac.assert(7, "read", { groupId: "left" });
    await rbac.assert(7, "read", { creatorId: "7" });
    await rbac.revoke("right", "read");
    await expect(rbac.assert(7, "read", { groupId: "left" })).rejects.toThrow();
    queries.length = 0;
    expect(await rbac.domain("tenant-b").where(7, "read")).toEqual({ OR: [] });
    expect(queries).toEqual(["member"]);
  });

  test("Condition-granted user ID only falls back when numeric string converts losslessly", async () => {
    const { useRbac } = await import("../src/plugins/rbac");
    const base = mockDb();
    const attempts: unknown[] = [];
    const db = {
      ...base,
      user: {
        async findUnique({ where }: { where: { id: string | number } }) {
          attempts.push(where.id);
          return where.id === 7 ? { id: 7, score: 200 } : null;
        },
      },
    };
    const service = useRbac(asClient(db), "user");
    await service.addGroup("edit", 3);
    await service.grant("edit", "publish", 0, "user.score > 100");
    for (const id of ["7", "007", "9007199254740993"]) {
      await service.join(id, "edit");
      attempts.length = 0;
      expect(await service.can(id, "publish")).toBe(id === "7");
      expect(attempts).toEqual(id === "7" ? ["7", 7] : [id]);
    }
  });

  test("Corrupted level and incomplete grant rows treated as unauthorized", async () => {
    const { useRbac } = await import("../src/plugins/rbac");
    const db = mockDb();
    const service = useRbac(asClient(db), "user");
    await service.addGroup("group", 1);
    await service.join("undefined", "group");
    await service.grant("group", "own", 0);
    await expect(service.assert("undefined", "own", {})).rejects.toThrow();
    await db.rbac.create({
      data: {
        domain: "",
        type: "grant",
        v0: "group",
        v1: "bad",
        level: -1,
        when: "",
      },
    });
    expect(await service.can("undefined", "bad")).toBe(false);
    expect(await service.where("undefined", "bad")).toEqual({ OR: [] });
  });

  test("Group / join / grant / check / data scope / revoke", async () => {
    const { useRbac } = await import("../src/plugins/rbac/index.ts");
    const db = mockDb();
    const rbac = useRbac(asClient(db), "user");

    expect(await rbac.groups()).toEqual([]);
    await rbac.addGroup("editor", 3, "editor");
    expect(await rbac.group("editor")).toEqual({
      id: "editor",
      level: 3,
      name: "editor",
    });
    expect(await rbac.join(7, "editor")).toBe(true);
    expect(await rbac.join(7, "editor")).toBe(false);
    expect(await rbac.groupsOf(7)).toEqual(["editor"]);

    expect(await rbac.grant("editor", "tx:read", 1)).toBe(true);
    expect(await rbac.grant("editor", "tx:read", 1)).toBe(false);
    expect(await rbac.can(7, "tx:read")).toBe(true);
    expect(await rbac.where(7, "tx:read")).toEqual({});
    expect(rbac.mergeWhere({}, { status: "ok" })).toEqual({ status: "ok" });

    expect(await rbac.grant("editor", "post:read", 0, "user.score > 100")).toBe(true);
    expect(await rbac.can(7, "post:read")).toBe(true);
    expect(await rbac.can(8, "post:read")).toBe(false);

    expect(await rbac.revoke("editor", "tx:read")).toBe(true);
    expect(await rbac.can(7, "tx:read")).toBe(false);
    expect(await rbac.deleteGroup("editor")).toBe(true);
    expect(await rbac.groupsOf(7)).toEqual([]);
  });
});
