/** HTTP full chain: method constraints, input interpretation, filters, the body-limit fast path, and CORS */
import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { Query, Mutation, Raw, SSE } from "../src/core/metadata.ts";
import { buildRouter } from "../src/core/router.ts";
import { Catch } from "../src/core/filter.ts";
import { useChannel } from "../src/core/sse.ts";
import { bodyReadError, limitRequestBody } from "../src/http/body-limit.ts";
import { corsMiddleware } from "../src/http/cors.ts";
import { createHttpHandler, type HttpHandler } from "../src/http/handler.ts";
import type { HttpMiddleware } from "../src/http/middleware.ts";
import type { Router } from "../src/core/router.ts";

const echoSchema = z.object({
  message: z.string(),
  n: z.number().optional(),
  flag: z.boolean().optional(),
  tags: z.array(z.number()).optional(),
});

class HttpDemo {
  @Query({ schema: echoSchema })
  echo(input: unknown) {
    return input;
  }

  @Mutation({ schema: z.object({ a: z.number() }) })
  add(input: { a: number }) {
    return { sum: input.a + 1 };
  }

  @SSE({ schema: z.object({ topic: z.string() }) })
  stream(input: { topic: string }) {
    const s = useChannel();
    s.send(input);
    s.close();
    return s;
  }

  @Raw()
  download() {
    return new Response("file-content", {
      headers: { "content-type": "text/plain" },
    });
  }

  @Query()
  boom(): never {
    throw new Error("boom-detail-must-not-leak");
  }
}

class UploadDemo {
  @Mutation({
    schema: z.object({ title: z.string(), file: z.instanceof(File) }),
  })
  upload(input: { title: string; file: File }) {
    return { title: input.title, size: input.file.size };
  }
}

class HandleFilter {
  catch() {
    return { status: 409, message: "caught", data: { hint: "x" } };
  }
}
class FilterDemo {
  @Catch(HandleFilter)
  @Query()
  handled(): never {
    throw new Error("raw");
  }
}

type HandlerOptions = {
  router?: Router;
  maxBodySize?: string;
  maxJsonSize?: string;
  maxFileSize?: string;
  middleware?: readonly HttpMiddleware[];
  tail?: readonly HttpMiddleware[];
};

function makeHandler(options: HandlerOptions = {}): HttpHandler {
  return createHttpHandler({
    router: options.router ?? buildRouter({ demo: HttpDemo }),
    endpoint: "/api",
    maxBodySize: options.maxBodySize ?? "200mb",
    maxJsonSize: options.maxJsonSize ?? "1mb",
    maxFileSize: options.maxFileSize ?? "20mb",
    middleware: options.middleware ?? [],
    tail: options.tail ?? [],
  });
}

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });

describe("RPC dispatch and input parsing", () => {
  test("POST Query / Mutation JSON success", async () => {
    const handler = makeHandler();
    const echo = await handler(post("demo/echo", JSON.stringify({ message: "hi", n: 2 })));
    expect(echo.status).toBe(200);
    expect(echo.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await echo.json()).toEqual({ message: "hi", n: 2 });

    const add = await handler(post("demo/add", JSON.stringify({ a: 41 })));
    expect(await add.json()).toEqual({ sum: 42 });
  });

  test("Zod validation failure maps to 400 with issues", async () => {
    const res = await makeHandler()(post("demo/echo", "{}"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      code: number;
      message: string;
      data: unknown[];
    };
    expect(body.code).toBe(400);
    expect(body.message).toBe("Invalid parameters");
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
  });

  test("urlencoded form fields coerced to number/boolean/JSON array per schema", async () => {
    const res = await makeHandler()(
      post("demo/echo", "message=hi&n=42&flag=true&tags=%5B1%2C2%5D", {
        "content-type": "application/x-www-form-urlencoded",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "hi",
      n: 42,
      flag: true,
      tags: [1, 2],
    });
  });

  test("multipart fields and files are parsed", async () => {
    const form = new FormData();
    form.set("title", "hello");
    form.set("file", new File(["abc"], "a.txt"));
    const res = await makeHandler({
      router: buildRouter({ upload: UploadDemo }),
    })(
      new Request("http://localhost/api/upload/upload", {
        method: "POST",
        body: form,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ title: "hello", size: 3 });
  });

  test("GET SSE reads args from ?input=; GET Raw passes through as-is", async () => {
    const handler = makeHandler();
    const input = encodeURIComponent(JSON.stringify({ topic: "x" }));
    const sse = await handler(new Request(`http://localhost/api/demo/stream?input=${input}&ignored=1`));
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    expect(await sse.text()).toContain('data: {"topic":"x"}');

    const raw = await handler(new Request("http://localhost/api/demo/download"));
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toBe("text/plain");
    expect(await raw.text()).toBe("file-content");
  });

  test("Malformed ?input= JSON maps to 400", async () => {
    const res = await makeHandler()(new Request("http://localhost/api/demo/stream?input=not-json"));
    expect(res.status).toBe(400);
  });

  test("Method constraints: wrong method 400 / unsupported 405 / unknown path 404 / OPTIONS 204", async () => {
    const handler = makeHandler();
    expect((await handler(new Request("http://localhost/api/demo/echo"))).status).toBe(400);
    expect((await handler(post("demo/download", ""))).status).toBe(400);
    expect((await handler(new Request("http://localhost/api/demo/echo", { method: "PUT" }))).status).toBe(405);
    expect((await handler(new Request("http://localhost/api/demo/missing"))).status).toBe(404);
    expect((await handler(new Request("http://localhost/api/demo/echo", { method: "OPTIONS" }))).status).toBe(204);
    expect((await handler(new Request("http://localhost/outside"))).status).toBe(404);
  });

  test("@Catch maps to custom status; uncaught exceptions map to 500 without leaking details", async () => {
    const handler = makeHandler({
      router: buildRouter({ f: FilterDemo, demo: HttpDemo }),
    });
    const caught = await handler(post("f/handled", "{}"));
    expect(caught.status).toBe(409);
    expect(await caught.json()).toEqual({
      code: 409,
      message: "caught",
      data: { hint: "x" },
    });

    const uncaught = await handler(post("demo/boom", "{}"));
    expect(uncaught.status).toBe(500);
    expect(await uncaught.json()).toEqual({
      code: 500,
      message: "Internal server error",
    });
  });
});

describe("body-limit fast path and stream throttling", () => {
  test("Valid content-length within limit: returns original Request", () => {
    const req = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-length": "5" },
      body: "hello",
    });
    expect(limitRequestBody(req, 10)).toBe(req);
    expect(limitRequestBody(req, 5)).toBe(req);
  });

  test("No body: returns original object directly", () => {
    const req = new Request("http://localhost/api");
    expect(limitRequestBody(req, 10)).toBe(req);
  });

  test("Stream throttling preserves original request abort signal", () => {
    const controller = new AbortController();
    const req = new Request("http://localhost/", {
      method: "POST",
      body: "hello",
      signal: controller.signal,
    });
    const limited = limitRequestBody(req, 10);
    controller.abort();
    expect(limited.signal.aborted).toBe(true);
  });

  test("content-length exceeds limit: immediate 413", () => {
    const req = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-length": "11" },
      body: "hello",
    });
    let status = 0;
    try {
      limitRequestBody(req, 10);
    } catch (err) {
      status = (err as Error & { cause?: { status: number } }).cause?.status ?? 0;
    }
    expect(status).toBe(413);
  });

  test("No content-length / chunked: rebuilds Request and throttles per chunk", async () => {
    const make = (text: string) => new Request("http://localhost/api", { method: "POST", body: text });
    const limitedOk = limitRequestBody(make("hello"), 10);
    expect(limitedOk).not.toBeInstanceOf(Error);
    expect(await limitedOk.text()).toBe("hello");

    const over = limitRequestBody(make("hello"), 3);
    let readError = false;
    try {
      await over.text();
    } catch {
      readError = true;
    }
    expect(readError).toBe(true);
    let status = 0;
    try {
      bodyReadError(over);
    } catch (err) {
      status = (err as Error & { cause?: { status: number } }).cause?.status ?? 0;
    }
    expect(status).toBe(413);
  });

  test("Invalid / negative / exponential lengths still take stream path (no original object returned)", () => {
    for (const length of ["abc", "-1", "1e3"]) {
      const req = new Request("http://localhost/api", {
        method: "POST",
        headers: { "content-length": length },
        body: "hello",
      });
      // 1e3 → Number() is 1000; use a larger max so it falls through to the regex branch.
      const limited = limitRequestBody(req, 2000);
      expect(limited).not.toBe(req);
    }
  });

  test("Exceptional read maps to 400 as malformed input", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("network hiccup"));
      },
    });
    const limited = limitRequestBody(new Request("http://localhost/api", { method: "POST", body: stream }), 100);
    await expect(limited.text()).rejects.toBeDefined();
    let status = 0;
    try {
      bodyReadError(limited);
    } catch (err) {
      status = (err as Error & { cause?: { status: number } }).cause?.status ?? 0;
    }
    expect(status).toBe(400);
  });

  test("HTTP layer: known-size over-limit, stream over-limit, malformed JSON → 413/413/400 respectively", async () => {
    const handler = makeHandler({ maxJsonSize: "10b" });
    const known = await handler(
      post("demo/echo", JSON.stringify({ message: "1234567890" }), {
        "content-length": "30",
      }),
    );
    expect(known.status).toBe(413);

    const big = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("01234567890123456789"));
        controller.close();
      },
    });
    const streaming = await handler(
      new Request("http://localhost/api/demo/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: big,
      }),
    );
    expect(streaming.status).toBe(413);

    const badJson = await makeHandler()(post("demo/echo", "not-json"));
    expect(badJson.status).toBe(400);
  });
});

describe("CORS and Set-Authorization exposure", () => {
  test("Preflight returns 204 with allowed origins/methods/headers", async () => {
    const res = await makeHandler({
      middleware: [
        corsMiddleware({
          origin: ["https://a.com"],
          exposedHeaders: ["X-Custom"],
        }),
      ],
    })(
      new Request("http://localhost/api/demo/echo", {
        method: "OPTIONS",
        headers: {
          Origin: "https://a.com",
          "Access-Control-Request-Method": "POST",
        },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://a.com");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET,HEAD,PUT,PATCH,POST,DELETE");
    expect(res.headers.get("Access-Control-Max-Age")).toBe("7200");
  });

  test("Actual response writes out exposedHeaders", async () => {
    const res = await makeHandler({
      middleware: [corsMiddleware({ origin: "*", exposedHeaders: ["X-Custom"] })],
    })(
      post("demo/echo", JSON.stringify({ message: "x" }), {
        Origin: "https://a.com",
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Expose-Headers")).toBe("X-Custom");
  });

  test("Disallowed origin skips Allow-Origin but sets Vary", async () => {
    const res = await makeHandler({
      middleware: [corsMiddleware({ origin: ["https://allowed.com"] })],
    })(
      new Request("http://localhost/api/demo/echo", {
        method: "POST",
        headers: {
          Origin: "https://evil.com",
          "content-type": "application/json",
        },
        body: JSON.stringify({ message: "x" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.headers.get("Vary")).toContain("Origin");
  });

  test("Set-Authorization auto-added to Expose-Headers when present", async () => {
    const setAuth: HttpMiddleware = async (ctx, next) => {
      ctx.set("Set-Authorization", "Bearer abc");
      await next();
    };
    const res = await makeHandler({ middleware: [setAuth] })(post("demo/echo", JSON.stringify({ message: "x" })));
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Authorization")).toBe("Bearer abc");
    expect(res.headers.get("Access-Control-Expose-Headers")).toBe("Set-Authorization");
  });
});
