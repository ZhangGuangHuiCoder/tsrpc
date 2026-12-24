/** Shared pure functions: size / duration / path / onion composition / error utilities */
import { describe, expect, test } from "bun:test";

import { errMessage, useException } from "../src/shared/error.ts";
import { isUnder, normalizePath, parseByteSize, parseDurationSec } from "../src/shared/parse.ts";
import { runOnion } from "../src/shared/onion.ts";

describe("parseByteSize", () => {
  test("Default unit b and multiplier units", () => {
    expect(parseByteSize("10")).toBe(10);
    expect(parseByteSize("1kb")).toBe(1024);
    expect(parseByteSize("2mb")).toBe(2 * 1024 * 1024);
    expect(parseByteSize("1gb")).toBe(1024 ** 3);
    expect(parseByteSize("1tb")).toBe(1024 ** 4);
  });

  test("Decimals floored, blanks, and custom label", () => {
    expect(parseByteSize("1.5mb")).toBe(Math.floor(1.5 * 1024 * 1024));
    expect(parseByteSize("  512kb  ")).toBe(512 * 1024);
    expect(() => parseByteSize("bad", "maxBodySize")).toThrow("maxBodySize");
    expect(parseByteSize("2mb", "maxBodySize")).toBe(2097152);
  });

  test("Invalid unit / negative / above safe integer all throw", () => {
    for (const bad of ["2MB", "-1", "1e3", "abc", "1 mb", ""]) {
      expect(() => parseByteSize(bad)).toThrow();
    }
    expect(() => parseByteSize("9007199254740992")).toThrow();
  });
});

describe("parseDurationSec", () => {
  test("Each time unit converted to seconds", () => {
    expect(parseDurationSec("500ms")).toBe(0.5);
    expect(parseDurationSec("30")).toBe(30);
    expect(parseDurationSec("90s")).toBe(90);
    expect(parseDurationSec("5m")).toBe(300);
    expect(parseDurationSec("2h")).toBe(7200);
    expect(parseDurationSec("7d")).toBe(604800);
    expect(parseDurationSec("1w")).toBe(604800);
  });

  test("Invalid and negative throw", () => {
    for (const bad of ["-1s", "1S", "1e3", "abc", "1 s"]) {
      expect(() => parseDurationSec(bad)).toThrow();
    }
  });
});

describe("normalizePath / isUnder", () => {
  test("normalizePath adds leading slash, strips trailing slash, normalizes empty", () => {
    expect(normalizePath(undefined)).toBe("/");
    expect(normalizePath("")).toBe("/");
    expect(normalizePath("  ")).toBe("/");
    expect(normalizePath("foo")).toBe("/foo");
    expect(normalizePath("/foo/")).toBe("/foo");
    expect(normalizePath("  /a/b/  ")).toBe("/a/b");
    expect(normalizePath("///")).toBe("/");
    expect(normalizePath("/")).toBe("/");
  });

  test("isUnder matches only same prefix or sub-path", () => {
    expect(isUnder("/api", "/api")).toBe(true);
    expect(isUnder("/api/x", "/api")).toBe(true);
    expect(isUnder("/apix", "/api")).toBe(false);
    expect(isUnder("/other", "/api")).toBe(false);
    expect(isUnder("/", "/")).toBe(true);
  });
});

describe("runOnion", () => {
  test("Zero layers: execute terminal directly", async () => {
    const result = await runOnion([], "ctx", () => "done");
    expect(result).toBe("done");
  });

  test("Multiple layers: enter in registration order, return in reverse", async () => {
    const trace: string[] = [];
    const mw = (name: string) => async (_ctx: string, next: () => Promise<string>) => {
      trace.push(`in:${name}`);
      const value = await next();
      trace.push(`out:${name}`);
      return `${value}:${name}`;
    };
    const result = await runOnion([mw("a"), mw("b")], "ctx", () => {
      trace.push("terminal");
      return "t";
    });
    expect(result).toBe("t:b:a");
    expect(trace).toEqual(["in:a", "in:b", "terminal", "out:b", "out:a"]);
  });

  test("Middleware not calling next short-circuits, terminal does not run", async () => {
    let terminalCalled = false;
    const result = await runOnion(
      [
        () => "short-circuit",
        () => {
          terminalCalled = true;
          return "unreachable";
        },
      ],
      "ctx",
      () => {
        terminalCalled = true;
        return "terminal";
      },
    );
    expect(result).toBe("short-circuit");
    expect(terminalCalled).toBe(false);
  });

  test("Synchronous exceptions become rejected Promises", async () => {
    const err = new Error("sync boom");
    await expect(
      runOnion(
        [
          () => {
            throw err;
          },
        ],
        "ctx",
        () => "ok",
      ),
    ).rejects.toBe(err);
  });

  test("Calling next() twice in the same layer is rejected", async () => {
    let terminalCount = 0;
    await expect(
      runOnion(
        [
          (_ctx, next) => {
            void next();
            return next();
          },
        ],
        "ctx",
        () => {
          terminalCount++;
          return "ok";
        },
      ),
    ).rejects.toThrow("next() called multiple times");
    expect(terminalCount).toBe(1);
  });
});

describe("useException / errMessage", () => {
  test("useException carries status and data into cause", () => {
    try {
      useException("unauthorized", { status: 401, data: { reason: "x" } });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe("unauthorized");
      expect((err as Error).cause).toEqual({
        status: 401,
        data: { reason: "x" },
      });
    }
  });

  test("errMessage handles Error / string / object / circular reference", () => {
    expect(errMessage(new Error("boom"))).toBe("boom");
    expect(errMessage("plain")).toBe("plain");
    expect(errMessage({ a: 1 })).toBe('{"a":1}');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(errMessage(circular)).toBe("[object Object]");
  });
});
