/** Core metadata, context, and the parseArgs argument-shape matrix */
import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { runWithRpcContext } from "../src/http/async-context.ts";
import { Controller, Mutation, Query, Raw, SSE, getControllerOptions, getProcedures, unwrapSchema } from "../src/core/metadata.ts";
import { Catch } from "../src/core/filter.ts";
import { buildRouter } from "../src/core/index.ts";
import { Ctx, Middleware, createContext, getMiddlewares } from "../src/core/middleware.ts";
import { getFilters, runExceptionFilters, type ExceptionHost } from "../src/core/filter.ts";

const noop = async (_ctx: unknown, next: () => Promise<unknown>) => next();

describe("Decorators and metadata", () => {
  @Controller({ tag: "demo-tag" })
  class MetaDemo {
    @Query({
      schema: z.object({ a: z.number() }),
      summary: "list summary",
      description: "list desc",
      deprecated: true,
    })
    list(a?: unknown) {
      return a;
    }

    @Mutation({ name: "renamed" })
    create(a?: unknown) {
      return a;
    }

    @SSE()
    stream() {
      return "sse";
    }

    @Raw()
    download() {
      return "raw";
    }

    @Middleware(noop)
    @Query()
    guarded() {
      return "guarded";
    }
  }

  test("@Controller records tag, empty object when unset", () => {
    expect(getControllerOptions(MetaDemo)).toEqual({ tag: "demo-tag" });
    class Plain {}
    expect(getControllerOptions(Plain)).toEqual({});
  });

  test("Four procedure decorators write kind / name / doc fields", () => {
    const procs = getProcedures(MetaDemo);
    expect(procs.map((p) => p.name)).toEqual(["list", "renamed", "stream", "download", "guarded"]);
    expect(procs.map((p) => p.kind)).toEqual(["query", "mutation", "sse", "raw", "query"]);
    expect(procs[0]).toMatchObject({
      summary: "list summary",
      description: "list desc",
      deprecated: true,
      methodKey: "list",
    });
    expect(procs[1]!.methodKey).toBe("create");
  });

  test("@Middleware readable on both methods and classes", () => {
    const method = MetaDemo.prototype.guarded as object;
    expect(getMiddlewares(method)).toEqual([noop]);
    expect(getMiddlewares(MetaDemo)).toEqual([]);
    @Middleware(noop)
    class WithClassMw {
      @Query()
      ping() {
        return 1;
      }
    }
    expect(getMiddlewares(WithClassMw)).toEqual([noop]);
  });

  test("unwrapSchema strips optional / nullable / default / pipe(in/out)", () => {
    const inner = z.object({ a: z.number() });
    expect(unwrapSchema(inner.optional())).toBe(inner);
    expect(unwrapSchema(inner.nullable())).toBe(inner);
    expect(unwrapSchema(inner.default({ a: 1 }))).toBe(inner);
    expect(unwrapSchema(inner)).toBe(inner);
    const pipe = z.string().transform((s) => s.length);
    expect(unwrapSchema(pipe, "in")).toBeInstanceOf(z.ZodString);
    expect((unwrapSchema(pipe, "out").def as { type: string }).type).toBe("transform");
  });

  test("buildRouter resolves procedures and strips unknown fields; throws on duplicate paths", () => {
    const router = buildRouter({ meta: MetaDemo });
    expect(router.size).toBe(5);
    expect(router.get("meta/list")?.method).toBe("meta.list");
    expect(router.get("meta/renamed")?.kind).toBe("mutation");
    expect(router.get("meta/stream")?.kind).toBe("sse");
    expect(router.get("meta/download")?.kind).toBe("raw");

    @Controller()
    class CleanController {
      @Query()
      ok() {
        return 1;
      }
    }
    @Controller()
    class AliasDup {
      @Query()
      a() {
        return 1;
      }
      @Query({ name: "a" })
      b() {
        return 2;
      }
    }
    expect(() => buildRouter({ x: MetaDemo, y: CleanController })).not.toThrow();
    expect(() => buildRouter({ dup: AliasDup })).toThrow("Duplicate procedure");
  });
});

describe("@Catch exception filter order", () => {
  class MethodFilter {
    catch() {
      return { status: 418, message: "method" };
    }
  }
  class ControllerFilter {
    catch() {
      return { status: 419, message: "controller" };
    }
  }
  class GlobalFilter {
    catch() {
      return { status: 420, message: "global" };
    }
  }

  @Catch(ControllerFilter)
  class FilterDemo {
    @Catch(MethodFilter)
    @Query()
    a() {
      throw new Error("boom");
    }

    @Query()
    b() {
      throw new Error("boom");
    }
  }
  class NoControllerFilter {
    @Query()
    c() {
      throw new Error("boom");
    }
  }

  const host: ExceptionHost = { method: "x.y", type: "query" };

  test("getFilters reads filters from method and class", () => {
    expect(getFilters(FilterDemo.prototype.a as object)).toHaveLength(1);
    expect(getFilters(FilterDemo)).toHaveLength(1);
    expect(getFilters(NoControllerFilter)).toHaveLength(0);
  });

  test("method → controller → global, first match returns", async () => {
    const filters = [new MethodFilter(), new ControllerFilter(), new GlobalFilter()];
    const handled = await runExceptionFilters(filters, new Error("x"), host);
    expect(handled).toEqual({ status: 418, message: "method" });

    const fallback = await runExceptionFilters([new ControllerFilter(), new GlobalFilter()], new Error("x"), host);
    expect(fallback).toEqual({ status: 419, message: "controller" });

    const global = await runExceptionFilters([new GlobalFilter()], new Error("x"), host);
    expect(global).toEqual({ status: 420, message: "global" });
    expect(await runExceptionFilters([], new Error("x"), host)).toBeUndefined();
  });

  test("Exception cause after filter mapping carries status / data", async () => {
    const router = buildRouter({ f: FilterDemo }, { filters: [GlobalFilter] });
    await expect(router.get("f/a")!.resolve()).rejects.toMatchObject({
      message: "method",
      cause: { status: 418 },
    });
  });

  test("Typed filter only matches declared exception type", async () => {
    class TypedError extends Error {}
    class TypedFilter {
      catch() {
        return { status: 409, message: "typed" };
      }
    }
    Catch(TypedError)(TypedFilter, {} as unknown as ClassDecoratorContext);
    expect(await runExceptionFilters([new TypedFilter()], new TypedError("x"), host)).toEqual({ status: 409, message: "typed" });
    expect(await runExceptionFilters([new TypedFilter()], new Error("x"), host)).toBeUndefined();
  });
});

describe("createContext / Ctx facade", () => {
  test("method/type/params/req are read-only and non-configurable, custom fields writable", () => {
    const req = new Request("http://localhost/x");
    const ctx = createContext({
      method: "demo.ping",
      type: "query",
      params: { a: 1 },
      req,
    });
    for (const key of ["method", "type", "params", "req"]) {
      const d = Object.getOwnPropertyDescriptor(ctx, key)!;
      expect(d.writable).toBe(false);
      expect(d.configurable).toBe(false);
      expect(d.enumerable).toBe(true);
      expect(Reflect.set(ctx, key, "changed")).toBe(false);
    }
    expect(ctx.method).toBe("demo.ping");
    expect(ctx.req).toBe(req);
    ctx.user = { id: 1 };
    expect(ctx.user).toEqual({ id: 1 });
  });

  test("Default session / sign / clear are noops", async () => {
    const ctx = createContext({ method: "m", type: "query" });
    expect(await ctx.session.get("k")).toBeUndefined();
    expect(await ctx.session.set("k", 1)).toBeUndefined();
    expect(await ctx.session.has("k")).toBe(false);
    expect(await ctx.session.delete("k")).toBe(false);
    expect(await ctx.session.toJSON()).toEqual({});
    await ctx.session.clear();
    expect(() => ctx.clear()).not.toThrow();
    await expect(ctx.sign({ sub: "a" })).rejects.toThrow("JWT not configured");
  });

  test("Ctx does not leak across concurrent requests; throws outside context", async () => {
    expect(() => Ctx.claims).toThrow("Missing RPC context");
    const make = (name: string) => createContext({ method: name, type: "query" });
    const a = make("a");
    const b = make("b");
    const read = async (ctx: ReturnType<typeof make>, delay: number) =>
      runWithRpcContext(ctx, async () => {
        await Bun.sleep(delay);
        return Ctx.method;
      });
    expect(await Promise.all([read(a, 5), read(b, 1)])).toEqual(["a", "b"]);
  });

  test("Ctx forwards reads, writes and key enumeration to the current request context", async () => {
    const ctx = createContext({ method: "demo.ping", type: "query" });
    await runWithRpcContext(ctx, async () => {
      // Reads go through to the current context
      expect(Ctx.method).toBe("demo.ping");
      expect(Ctx.type).toBe("query");
      expect(Ctx.claims).toBeUndefined();

      // Writes land on the current context, not on the facade
      Ctx.user = { id: 7 };
      expect(ctx.user).toEqual({ id: 7 });

      // The session object is the context's own, so its methods keep working
      expect(Ctx.session).toBe(ctx.session);
      await Ctx.session.set("k", 1);

      // Key enumeration sees the context's own fields
      expect(Object.keys(Ctx)).toContain("method");
      expect(Object.keys(Ctx)).toContain("session");
      expect("user" in Ctx).toBe(true);

      // Read-only fields stay read-only
      expect(Reflect.set(Ctx, "method", "changed")).toBe(false);
    });
  });
});

describe("parseArgs argument shape matrix (observed via buildRouter.resolve)", () => {
  class ArgsDemo {
    @Query()
    none(a?: unknown, b?: unknown) {
      return [a, b];
    }

    @Query()
    scalar(a?: unknown) {
      return a;
    }

    @Query()
    multi(a?: unknown, b?: unknown, c?: unknown) {
      return [a, b, c];
    }

    @Query({ schema: z.array(z.unknown()) })
    unknownArr(a?: unknown) {
      return a;
    }

    @Query({ schema: z.array(z.number()) })
    numArr(a?: unknown) {
      return a;
    }

    @Query({ schema: z.tuple([z.string(), z.number()]) })
    tuple(a?: unknown, b?: unknown) {
      return [a, b];
    }

    @Query({ schema: z.union([z.array(z.number()), z.number()]) })
    ambiguous(a?: unknown) {
      return a;
    }

    @Query({ schema: z.object({ n: z.number().default(7) }) })
    defaultField(a?: unknown) {
      return a;
    }

    @Query({ schema: z.object({ name: z.string() }) })
    strictObj(a?: unknown) {
      return a;
    }
  }

  const router = buildRouter({ demo: ArgsDemo });
  const call = (path: string, params?: unknown) => router.get(`demo/${path}`)!.resolve(params);

  test("No schema: no-args / single scalar / multi positional", async () => {
    expect(await call("none")).toEqual([undefined, undefined]);
    expect(await call("scalar", "x")).toBe("x");
    expect(await call("multi", ["x", 2, true])).toEqual(["x", 2, true]);
  });

  test("z.array(z.number()) unwraps single array argument correctly", async () => {
    expect(await call("numArr", [[1, 2, 3]])).toEqual([1, 2, 3]);
  });

  test("z.array(z.unknown()) unwraps once, does not double-wrap", async () => {
    // Regression: client argsToParams(['a','b']) sends [['a','b']],
    // parseArgs unwraps once → safeParse(['a','b']) succeeds, handler receives ['a','b'].
    expect(await call("unknownArr", [["a", "b"]])).toEqual(["a", "b"]);
  });

  test("When schema accepts both wrapped array and scalar, single-element array prefers unwrap", async () => {
    // Contract: params=[5] can validate as z.array(z.number()) or unwrapped to 5 as z.number();
    // parseArgs must unwrap first to avoid treating [5] as the business array.
    expect(await call("ambiguous", [5])).toBe(5);
    // A genuine single-array argument still parses as array normally.
    expect(await call("ambiguous", [[1, 2]])).toEqual([1, 2]);
  });

  test("ZodTuple validates positional args and returns fixed-length spread", async () => {
    expect(await call("tuple", ["x", 2])).toEqual(["x", 2]);
    await expect(call("tuple", ["x", "2"])).rejects.toBeInstanceOf(z.ZodError);
  });

  test("default field: empty object triggers field default", async () => {
    expect(await call("defaultField", {})).toEqual({ n: 7 });
  });

  test("default field effective on no-arg call (null/undefined fallback to {})", async () => {
    // Regression: client sends null on no-arg call, parseArgs falls back to {} after direct parse fails,
    // yielding the field default { n: 7 }.
    expect(await call("defaultField", null)).toEqual({ n: 7 });
    expect(await call("defaultField", undefined)).toEqual({ n: 7 });
  });

  test("Object schema strips unknown fields; invalid input throws ZodError", async () => {
    expect(await call("strictObj", { name: "x", extra: 1 })).toEqual({
      name: "x",
    });
    await expect(call("strictObj", {})).rejects.toBeInstanceOf(z.ZodError);
  });
});
