/** Authentication focus: JWT, authMiddleware's three states and direct-call regression, SessionService, and claims reuse/fallback */
import { afterAll, beforeAll, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JwtService, SessionService, authMiddleware, configureJwt, extractBearer } from "../src/core/auth.ts";
import { createContext, type Context } from "../src/core/middleware.ts";
import { applyContextHeaders, runWithRequest, runWithRpcContext, tryGetContext } from "../src/http/async-context.ts";
import { Cache, closeCache, configureCache } from "../src/plugins/cache/index.ts";

const SECRET_A = "0123456789abcdef0123456789abcdef";
const SECRET_B = "fedcba9876543210fedcba9876543210";
let dir: string;

function reqWith(token?: string): Request {
  return new Request("http://localhost/api/demo/ping", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

/** Create a token with a valid sub */
function tokenFor(sub: string): Promise<string> {
  return new JwtService().sign({ sub });
}

/** Real chain: request with token → RPC context → authMiddleware verification → business logic inside next.
 *  ctx.claims is no longer written by hand: the Session identity anchor is recorded in a WeakMap after authMiddleware verification. */
async function withAuth<T>(token: string | undefined, fn: (ctx: Context) => Promise<T>): Promise<T> {
  return runWithRequest(reqWith(token), async () => {
    const ctx = createContext({ method: "m", type: "query" });
    return runWithRpcContext(ctx, async () => (await authMiddleware(ctx, () => fn(ctx))) as T);
  });
}

/** Only a request header, no RPC context (forces currentClaims to fall back to verification) */
function withHeader<T>(token: string, fn: () => Promise<T>): Promise<T> {
  return runWithRequest(reqWith(token), fn);
}

/** Manually forge an HS256 token with a given payload, to construct abnormal inputs such as a missing sub */
function forge(payload: Record<string, unknown>, secret: string): string {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

beforeAll(async () => {
  await closeCache();
  dir = mkdtempSync(join(tmpdir(), "tsrpc-auth-"));
  configureCache({ store: "file", fileDir: dir });
  configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
});

afterAll(async () => {
  setSystemTime();
  mock.restore();
  await closeCache();
  rmSync(dir, { recursive: true, force: true });
  configureJwt();
  configureCache();
});

describe("JwtService", () => {
  test("sign/verify round-trip sets iat and exp", async () => {
    const jwt = new JwtService();
    const token = await jwt.sign({ sub: "alice", role: "admin" });
    expect(token.split(".")).toHaveLength(3);
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(payload.sub).toBe("alice");
    expect(payload.role).toBe("admin");
    expect(typeof payload.iat).toBe("number");
    expect(typeof payload.exp).toBe("number");

    const claims = await withHeader(token, () => jwt.verify());
    expect(claims.sub).toBe("alice");
    expect(claims.role).toBe("admin");
  });

  test("Empty sub rejected during sign", async () => {
    await expect(new JwtService().sign({ sub: "" })).rejects.toThrow("claims.sub must not be empty");
  });

  test("Wrong secret / tampered token rejected with 401", async () => {
    const token = await tokenFor("alice");
    configureJwt({ secret: SECRET_B, expiresIn: "1h", sliding: 0 });
    await expect(withHeader(token, () => new JwtService().verify())).rejects.toMatchObject({ cause: { status: 401 } });
    configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });

    const [head, body, sig] = token.split(".") as [string, string, string];
    // 篡改中间字符：末字符含 2 位 base64url 填充位，改它有一定概率解码后签名不变
    const i = Math.floor(sig.length / 2);
    const tampered = `${head}.${body}.${sig.slice(0, i)}${sig[i] === "a" ? "b" : "a"}${sig.slice(i + 1)}`;
    await expect(withHeader(tampered, () => new JwtService().verify())).rejects.toMatchObject({ cause: { status: 401 } });
  });

  test("Expired token rejected with 401", async () => {
    const token = await tokenFor("exp");
    const before = Date.now();
    setSystemTime(new Date(before + 2 * 60 * 60 * 1000));
    try {
      await expect(withHeader(token, () => new JwtService().verify())).rejects.toMatchObject({
        message: "JWT token has expired",
        cause: { status: 401 },
      });
    } finally {
      setSystemTime();
    }
  });

  test("Payload missing sub rejected with 401", async () => {
    const token = forge({ iat: Math.floor(Date.now() / 1000) + 100 }, SECRET_A);
    await expect(withHeader(token, () => new JwtService().verify())).rejects.toMatchObject({
      message: "JWT payload is missing sub",
      cause: { status: 401 },
    });
  });

  test("Bad format / unsupported alg rejected with 401", async () => {
    for (const token of ["abc", "a.b", "a.b.c.d", forgeBadAlg()]) {
      await expect(withHeader(token, () => new JwtService().verify())).rejects.toMatchObject({ cause: { status: 401 } });
    }
  });

  test("Sliding renewal threshold: only renew near expiry and write Set-Authorization", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "100s", sliding: 0.6 });
    try {
      const jwt = new JwtService();
      const token = await jwt.sign({ sub: "slide" });

      // Remaining 100s > threshold 60s: no renewal
      await withHeader(token, async () => {
        await jwt.verify();
        expect(tryGetContext()!.headers.get("Set-Authorization")).toBeNull();
      });

      // Remaining 50s < threshold 60s: renewal triggered
      const before = Date.now();
      setSystemTime(new Date(before + 50_000));
      try {
        await withHeader(token, async () => {
          const claims = await jwt.verify();
          expect(claims.sub).toBe("slide");
          const renewed = tryGetContext()!.headers.get("Set-Authorization");
          expect(renewed).toBeTruthy();
          expect(renewed).not.toBe(`Bearer ${token}`);
        });
      } finally {
        setSystemTime();
      }
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("No renewal when sliding=0", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "100s", sliding: 0 });
    try {
      const jwt = new JwtService();
      const token = await jwt.sign({ sub: "noslide" });
      const before = Date.now();
      setSystemTime(new Date(before + 90_000));
      try {
        await withHeader(token, async () => {
          await jwt.verify();
          expect(tryGetContext()!.headers.get("Set-Authorization")).toBeNull();
        });
      } finally {
        setSystemTime();
      }
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("Custom sliding threshold controls renewal point", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "100s", sliding: 0.2 });
    try {
      const jwt = new JwtService();
      const token = await jwt.sign({ sub: "custom-threshold" });
      const before = Date.now();

      // Remaining 50s > threshold 20s: no renewal
      setSystemTime(new Date(before + 50_000));
      try {
        await withHeader(token, async () => {
          await jwt.verify();
          expect(tryGetContext()!.headers.get("Set-Authorization")).toBeNull();
        });
      } finally {
        setSystemTime();
      }

      // Remaining 10s < threshold 20s: renewal triggered
      setSystemTime(new Date(before + 90_000));
      try {
        await withHeader(token, async () => {
          await jwt.verify();
          expect(tryGetContext()!.headers.get("Set-Authorization")).toBeTruthy();
        });
      } finally {
        setSystemTime();
      }
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("Invalid jwt.sliding rejected at configuration time", () => {
    for (const sliding of [-0.1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => configureJwt({ secret: SECRET_A, sliding })).toThrow("Invalid jwt.sliding");
    }
  });

  test("clear and sign write headers into request", async () => {
    const jwt = new JwtService();
    await runWithRequest(reqWith(), async () => {
      const token = await jwt.sign({ sub: "h" });
      expect(tryGetContext()?.req?.headers.get("authorization")).toBe(`Bearer ${token}`);
      jwt.clear();
      expect(tryGetContext()!.headers.get("Set-Authorization")).toBe("");
    });
  });
});

function forgeBadAlg(): string {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const now = Math.floor(Date.now() / 1000) + 100;
  const head = b64(JSON.stringify({ alg: "none", typ: "JWT" }));
  const body = b64(JSON.stringify({ sub: "x", exp: now }));
  return `${head}.${body}.sig`;
}

describe("extractBearer", () => {
  test("Case and whitespace tolerant", () => {
    expect(extractBearer("Bearer abc")).toBe("abc");
    expect(extractBearer("bearer abc")).toBe("abc");
    expect(extractBearer("  BeArEr   abc  ")).toBe("abc");
  });

  test("Null / non-Bearer returns null, malformed throws 401", () => {
    expect(extractBearer(null)).toBeNull();
    expect(extractBearer("")).toBeNull();
    expect(extractBearer("   ")).toBeNull();
    expect(extractBearer("Basic abc")).toBeNull();
    try {
      extractBearer("Bearer   ");
      throw new Error("should have thrown");
    } catch (err) {
      expect((err as Error & { cause?: { status: number } }).cause?.status).toBe(401);
    }
  });
});

describe("authMiddleware", () => {
  test("No header: claims stays undefined, public procedure runs and returns value through", async () => {
    await runWithRequest(reqWith(), async () => {
      const ctx = createContext({ method: "m", type: "query" });
      let calls = 0;
      const result = await authMiddleware(ctx, async () => {
        calls++;
        return "ok";
      });
      expect(result).toBe("ok");
      expect(calls).toBe(1);
      expect(ctx.claims).toBeUndefined();
      expect(ctx.session).toBeInstanceOf(SessionService);
      expect(typeof ctx.sign).toBe("function");
      expect(typeof ctx.clear).toBe("function");
    });
  });

  test("Valid token: claims correct and response carries Set-Authorization", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "10s", sliding: 0.6 });
    try {
      const token = await tokenFor("valid");
      const before = Date.now();
      setSystemTime(new Date(before + 7_000));
      try {
        const res = await runWithRequest(reqWith(token), async () => {
          const ctx = createContext({ method: "m", type: "query" });
          await authMiddleware(ctx, async () => undefined);
          expect(ctx.claims?.sub).toBe("valid");
          return applyContextHeaders(new Response("ok"));
        });
        expect(res.headers.get("Set-Authorization")).toBeTruthy();
        expect(res.headers.get("Access-Control-Expose-Headers")).toContain("Set-Authorization");
      } finally {
        setSystemTime();
      }
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("Invalid / expired token: swallowed, claims undefined, next still called once", async () => {
    for (const token of ["bad.token.here", await tokenFor("expired")]) {
      const useExpired = token !== "bad.token.here";
      const before = Date.now();
      if (useExpired) setSystemTime(new Date(before + 2 * 60 * 60 * 1000));
      try {
        await runWithRequest(reqWith(token), async () => {
          const ctx = createContext({ method: "m", type: "query" });
          let calls = 0;
          await expect(
            authMiddleware(ctx, async () => {
              calls++;
            }),
          ).resolves.toBeUndefined();
          expect(calls).toBe(1);
          expect(ctx.claims).toBeUndefined();
        });
      } finally {
        if (useExpired) setSystemTime();
      }
    }
  });

  test("[Regression] Direct call without request context: no throw, next once, return value passed through, claims undefined, verify never invoked", async () => {
    const ctx: Context = createContext({ method: "m", type: "query" });
    let calls = 0;
    const verifySpy = spyOn(JwtService.prototype, "verify");
    try {
      const result = await authMiddleware(ctx, async () => {
        calls++;
        return "sentinel";
      });
      expect(result).toBe("sentinel");
      expect(calls).toBe(1);
      expect(ctx.claims).toBeUndefined();
      // Optimization: no request header means verify never even enters (old impl called it and swallowed "Missing request context")
      expect(verifySpy).not.toHaveBeenCalled();
    } finally {
      verifySpy.mockRestore();
    }
  });
});

describe("SessionService", () => {
  const session = new SessionService();

  test("get/set/has/delete/clear/toJSON basic CRUD", async () => {
    await withAuth(await tokenFor("crud"), async () => {
      expect(await session.get("k")).toBeUndefined();
      expect(await session.set("k", { a: 1 })).toBe(session);
      expect(await session.get("k")).toEqual({ a: 1 });
      expect(await session.has("k")).toBe(true);
      expect(await session.toJSON()).toEqual({ k: { a: 1 } });
      expect(await session.delete("k")).toBe(true);
      expect(await session.delete("k")).toBe(false);
      expect(await session.has("k")).toBe(false);
      await session.set("x", 1);
      await session.set("y", 2);
      await session.clear();
      expect(await session.toJSON()).toEqual({});
    });
  });

  test("Dangerous keys rejected", async () => {
    await withAuth(await tokenFor("unsafe"), async () => {
      for (const key of ["__proto__", "constructor", "prototype"]) {
        await expect(session.set(key, 1)).rejects.toThrow(`Invalid session key: ${key}`);
      }
    });
  });

  test("[Privilege regression] After downstream replaces or mutates ctx.claims in place, Session still belongs to alice", async () => {
    const alice = await tokenFor("alice");
    const verifySpy = spyOn(JwtService.prototype, "verify");
    try {
      await withAuth(alice, async (ctx) => {
        expect(ctx.claims?.sub).toBe("alice");
        // In-place mutation: this object once shared a reference with the WeakMap cache; after snapshot freezing Reflect.set returns false without throwing
        const verified = ctx.claims!;
        Reflect.set(verified, "sub", "victim2");
        expect(await session.set("inplace", "alice-data-2")).toBe(session);
        // Full replacement: old path already blocked, keep this assertion
        ctx.claims = { sub: "victim" };
        expect(await session.set("who", "alice-data")).toBe(session);
        // Performance contract: header unchanged, tampering with claims must not trigger re-verification (blocks the fake fix of "always fall back to verify")
        expect(verifySpy).toHaveBeenCalledTimes(1);
      });
      expect(await Cache.get("session_alice")).toMatchObject({
        who: "alice-data",
        inplace: "alice-data-2",
      });
      expect(await Cache.get("session_victim")).toBeUndefined();
      expect(await Cache.get("session_victim2")).toBeUndefined();
    } finally {
      verifySpy.mockRestore();
    }
  });

  test("[Privilege regression] After ctx.sign(bob), Session belongs to bob, alice data unchanged", async () => {
    await Cache.set("session_alice", { before: 1 }, 60);
    const verifySpy = spyOn(JwtService.prototype, "verify");
    try {
      await withAuth(await tokenFor("alice"), async (ctx) => {
        expect(ctx.claims?.sub).toBe("alice");
        await ctx.sign({ sub: "bob" });
        expect(await session.set("who", "bob-data")).toBe(session);
        // authMiddleware verifies alice once; sign changes header so fall-back verify triggers once for the new token
        expect(verifySpy).toHaveBeenCalledTimes(2);
      });
      expect(await Cache.get("session_bob")).toEqual({ who: "bob-data" });
      expect(await Cache.get("session_alice")).toEqual({ before: 1 });
    } finally {
      verifySpy.mockRestore();
    }
  });

  test("[Privilege regression] Login-style sign without initial token writes new sub into Session", async () => {
    await withAuth(undefined, async (ctx) => {
      expect(ctx.claims).toBeUndefined();
      await ctx.sign({ sub: "fresh-login" });
      expect(await session.set("k", "v")).toBe(session);
    });
    expect(await Cache.get("session_fresh-login")).toEqual({ k: "v" });
  });

  test("Consecutive Session operations with unchanged token verify only once (performance contract)", async () => {
    const verifySpy = spyOn(JwtService.prototype, "verify");
    try {
      await withAuth(await tokenFor("stable"), async (ctx) => {
        expect(ctx.claims?.sub).toBe("stable");
        await session.set("a", 1);
        expect(await session.get("a")).toBe(1);
        expect(await session.has("a")).toBe(true);
        // Main assertion is correct behavior; spy only serves as the performance contract that re-verify doesn't happen
        expect(verifySpy).toHaveBeenCalledTimes(1);
      });
      expect(await Cache.get("session_stable")).toEqual({ a: 1 });
    } finally {
      verifySpy.mockRestore();
    }
  });

  test("[Privilege regression] Consecutive Session ops inside sliding renewal window do not re-verify", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "100s", sliding: 0.6 });
    const token = await tokenFor("slider");
    const before = Date.now();
    // Remaining 50s < threshold 60s: authMiddleware triggers sliding renewal during verify and rewrites the header
    setSystemTime(new Date(before + 50_000));
    const verifySpy = spyOn(JwtService.prototype, "verify");
    try {
      await withAuth(token, async (ctx) => {
        expect(ctx.claims?.sub).toBe("slider");
        await session.set("a", 1);
        expect(await session.get("a")).toBe(1);
        // Cached value is the final renewed token, so no further fall-back verify
        expect(verifySpy).toHaveBeenCalledTimes(1);
        expect(tryGetContext()!.headers.get("Set-Authorization")).toBeTruthy();
      });
      expect(await Cache.get("session_slider")).toEqual({ a: 1 });
    } finally {
      verifySpy.mockRestore();
      setSystemTime();
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("Still verify from header and key correctly when no rpc.claims", async () => {
    const token = await tokenFor("fallback");
    await withHeader(token, () => session.set("fb", 1));
    expect(await Cache.get("session_fallback")).toEqual({ fb: 1 });
  });

  test("Expired token directly calling Session without ctx.claims still 401", async () => {
    const token = await tokenFor("expired-direct");
    const before = Date.now();
    setSystemTime(new Date(before + 2 * 60 * 60 * 1000));
    try {
      await expect(withHeader(token, () => session.get("k"))).rejects.toMatchObject({ cause: { status: 401 } });
    } finally {
      setSystemTime();
    }
  });

  test("Entry expires after TTL; sliding mode refreshes mtime on read", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "3s", sliding: 0.6 });
    try {
      await withAuth(await tokenFor("ttl"), () => session.set("k", "v"));
      const file = join(dir, "session_ttl.json");
      expect(statSync(file).mtimeMs).toBeGreaterThan(0);
      const before = statSync(file).mtimeMs;
      await Bun.sleep(1);
      await withAuth(await tokenFor("ttl"), () => session.get("k"));
      expect(statSync(file).mtimeMs).toBeGreaterThan(before);

      // Read does not refresh when sliding=false
      configureJwt({ secret: SECRET_A, expiresIn: "3s", sliding: 0 });
      const frozen = statSync(file).mtimeMs;
      await Bun.sleep(1);
      await withAuth(await tokenFor("ttl"), () => session.get("k"));
      expect(statSync(file).mtimeMs).toBe(frozen);

      // Cache auto-expires after TTL
      const token = await tokenFor("ttl-expire");
      await withHeader(token, () => session.set("ttl", "short"));
      const expireBefore = Date.now();
      setSystemTime(new Date(expireBefore + 5_000));
      try {
        const fresh = await tokenFor("ttl-expire");
        await expect(withHeader(fresh, () => session.get("ttl"))).resolves.toBeUndefined();
      } finally {
        setSystemTime();
      }
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  }, 15000);

  test("Session.touch refreshes TTL without changing data, even when sliding=0", async () => {
    configureJwt({ secret: SECRET_A, expiresIn: "3s", sliding: 0 });
    try {
      const token = await tokenFor("touch");
      await withHeader(token, () => session.set("k", "v"));
      const file = join(dir, "session_touch.json");
      const before = statSync(file).mtimeMs;
      const sizeBefore = statSync(file).size;
      await Bun.sleep(1);
      await withHeader(token, () => session.touch());
      expect(statSync(file).mtimeMs).toBeGreaterThan(before);
      expect(statSync(file).size).toBe(sizeBefore);
      await withHeader(token, () => expect(session.get("k")).resolves.toBe("v"));

      // Custom ttl also refreshes mtime
      const customBefore = statSync(file).mtimeMs;
      await Bun.sleep(1);
      await withHeader(token, () => session.touch(10));
      expect(statSync(file).mtimeMs).toBeGreaterThan(customBefore);

      // Invalid ttl and missing token
      await expect(withHeader(token, () => session.touch(-1))).rejects.toThrow("Invalid session ttl");
      await expect(withHeader("", () => session.touch())).rejects.toMatchObject({ cause: { status: 401 } });
    } finally {
      configureJwt({ secret: SECRET_A, expiresIn: "1h", sliding: 0.6 });
    }
  });

  test("Lock contention: writes succeed after holder releases", async () => {
    await withAuth(await tokenFor("lock"), async () => {
      const cache = Cache;
      expect(await cache.tryAcquireLock("session-lock:lock", 1)).toBe(true);
      const release = new Promise<void>((resolve) => {
        setTimeout(() => {
          void cache.delete("session-lock:lock").then(() => resolve());
        }, 30);
      });
      const started = Date.now();
      const writing = session.set("k", 1);
      await release;
      expect(await writing).toBe(session);
      expect(Date.now() - started).toBeGreaterThanOrEqual(20);
      expect(await session.get("k")).toBe(1);
    });
  });

  test("Lock timeout: throws 503 after waiting >1s", async () => {
    await withAuth(await tokenFor("busy"), async () => {
      mkdirSync(dir, { recursive: true });
      const lockPath = join(dir, ".lock-session-lock%3Abusy");
      writeFileSync(lockPath, "");
      const farFuture = Date.now() / 1000 + 3600;
      utimesSync(lockPath, farFuture, farFuture);
      try {
        const started = Date.now();
        await expect(session.set("k", 1)).rejects.toMatchObject({
          cause: { status: 503 },
        });
        expect(Date.now() - started).toBeGreaterThanOrEqual(800);
      } finally {
        rmSync(lockPath, { force: true });
      }
    });
  }, 5000);
});
