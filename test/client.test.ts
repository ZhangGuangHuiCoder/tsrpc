/** Client: request helpers and the full useClient chain with mock fetch (via the leaf entry browser.ts) */
import { describe, expect, test } from "bun:test";

import { useClient } from "../src/client/browser.ts";
import { argsToParams, findHeader, methodToUrl, parseJson, toHeaderMap, withInput, type ClientFetch, type ClientRequestInit, type ClientResponse } from "../src/client/shared.ts";
import { applyToken, createTokenStore, saveResponseToken, type TokenStorage } from "../src/client/token.ts";
import { callSse } from "../src/client/sse.ts";
import type { ClientRuntime } from "../src/client/shared.ts";

type Call = { url: string; init: ClientRequestInit };

function okResponse(text: string, headers?: Headers): ClientResponse {
  return {
    status: 200,
    ok: true,
    headers: headers ?? new Headers(),
    text: async () => text,
  };
}

describe("Client request helpers", () => {
  test("argsToParams: no-args null / single scalar as-is / single array wrapped once / multi-arg tuple", () => {
    expect(argsToParams([])).toBeNull();
    expect(argsToParams(["x"])).toBe("x");
    expect(argsToParams([["a", "b"]])).toEqual([["a", "b"]]);
    expect(argsToParams(["x", 2])).toEqual(["x", 2]);
  });

  test("methodToUrl joins controller/procedure and normalizes trailing slash", () => {
    expect(methodToUrl("/api", "demo.echo")).toBe("/api/demo/echo");
    expect(methodToUrl("/api///", "demo.sub.echo")).toBe("/api/demo/sub/echo");
  });

  test("withInput appends ?input=JSON only when input present", () => {
    expect(withInput("/api/x", null)).toBe("/api/x");
    expect(withInput("/api/x", undefined)).toBe("/api/x");
    expect(withInput("/api/x", { a: 1 })).toBe("/api/x?input=%7B%22a%22%3A1%7D");
  });

  test("parseJson distinguishes invalid JSON from valid null", () => {
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseJson("null")).toBeNull();
    expect(parseJson("not json")).toBeUndefined();
  });

  test("toHeaderMap flattens Headers / arrays / objects; findHeader is case-insensitive", () => {
    expect(toHeaderMap()).toEqual({});
    expect(toHeaderMap(new Headers({ a: "1" }))).toEqual({ a: "1" });
    expect(
      toHeaderMap([
        ["X-A", "1"],
        ["X-B", "2"],
      ]),
    ).toEqual({ "X-A": "1", "X-B": "2" });
    expect(toHeaderMap({ a: "1", b: 2 as never })).toEqual({ a: "1" });
    const map = toHeaderMap({ "Content-Type": "application/json" });
    expect(findHeader(map, "content-type")).toBe("Content-Type");
    expect(findHeader(map, "missing")).toBeUndefined();
  });

  test("Token helpers: applyToken does not override explicit headers, saveResponseToken syncs storage", () => {
    const headers: Record<string, string> = {};
    applyToken(headers, "Bearer abc");
    expect(headers.Authorization).toBe("Bearer abc");
    applyToken(headers, "Bearer xyz");
    expect(headers.Authorization).toBe("Bearer abc");
    const explicit: Record<string, string> = { Authorization: "Basic 1" };
    applyToken(explicit, "Bearer abc");
    expect(explicit.Authorization).toBe("Basic 1");

    const store = createTokenStore("test-token-key");
    store.set("Bearer abc");
    expect(store.get()).toBe("Bearer abc");
    saveResponseToken({ headers: new Headers({ "Set-Authorization": "" }) }, store);
    expect(store.get()).toBeNull();
  });
});

type MockClient = {
  demo: {
    echo: {
      query: (...args: unknown[]) => Promise<unknown>;
      mutate: (...args: unknown[]) => Promise<unknown>;
    };
  };
};

describe("useClient + mock ClientFetch", () => {
  test("Common headers flattened, URL joined, JSON body and response decoded", async () => {
    const calls: Call[] = [];
    const fetchMock: ClientFetch = async (url, init) => {
      calls.push({ url, init });
      return okResponse(JSON.stringify({ ok: true }));
    };
    const client = useClient({
      url: "/api",
      headers: new Headers({ "X-Tenant": "t1" }),
      fetch: fetchMock,
    }) as unknown as MockClient;

    expect(await client.demo.echo.query({ message: "hi" })).toEqual({
      ok: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/demo/echo");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers).toEqual({
      // Headers.forEach normalizes keys to lower case
      "x-tenant": "t1",
      "content-type": "application/json",
    });
    expect(calls[0]!.init.body).toBe('{"message":"hi"}');

    await client.demo.echo.mutate("x", 2);
    expect(calls[1]!.init.body).toBe('["x",2]');
  });

  test("Token auto-injected and written back from Set-Authorization", async () => {
    let token: string | null = "Bearer stored";
    const storage: TokenStorage = {
      get: () => token,
      set: (value: string | null) => {
        token = value;
      },
    };
    const calls: Call[] = [];
    const fetchMock: ClientFetch = async (url, init) => {
      calls.push({ url, init });
      return okResponse("1", new Headers({ "Set-Authorization": "Bearer fresh" }));
    };
    const client = useClient({
      url: "/api",
      headers: { Authorization: "Bearer explicit" },
      fetch: fetchMock,
      storage,
    }) as unknown as MockClient;
    expect(await client.demo.echo.query()).toBe(1);
    expect(calls[0]!.init.headers.Authorization).toBe("Bearer explicit");

    const client2 = useClient({
      url: "/api",
      fetch: fetchMock,
      storage,
    }) as unknown as MockClient;
    await client2.demo.echo.query();
    // First call already wrote token back from response header; second call reads the updated value
    expect(calls[1]!.init.headers.Authorization).toBe("Bearer fresh");
    expect(token).toBe("Bearer fresh");
  });

  test("Error responses throw Error carrying status / data", async () => {
    const fetchMock: ClientFetch = async () => ({
      status: 400,
      ok: false,
      headers: new Headers(),
      text: async () => JSON.stringify({ code: 400, message: "bad", data: { f: "x" } }),
    });
    const client = useClient({
      url: "/api",
      fetch: fetchMock,
    }) as unknown as MockClient;
    await expect(client.demo.echo.query()).rejects.toMatchObject({
      message: "bad",
      cause: { status: 400, data: { f: "x" } },
    });
  });

  test("Non-JSON success rejected; non-JSON error body falls back to generic message", async () => {
    const good: ClientFetch = async () => okResponse("not json");
    const client = useClient({
      url: "/api",
      fetch: good,
    }) as unknown as MockClient;
    await expect(client.demo.echo.query()).rejects.toThrow("RPC response is not valid JSON");

    const bad: ClientFetch = async () => ({
      status: 500,
      ok: false,
      headers: new Headers(),
      text: async () => "plain error",
    });
    const client2 = useClient({
      url: "/api",
      fetch: bad,
    }) as unknown as MockClient;
    await expect(client2.demo.echo.query()).rejects.toMatchObject({
      message: "Request failed",
      cause: { status: 500 },
    });
  });

  test("Blob input auto-converted to FormData, content-type removed", async () => {
    const calls: Call[] = [];
    const fetchMock: ClientFetch = async (_url, init) => {
      calls.push({ url: _url, init });
      return okResponse("{}");
    };
    const client = useClient({
      url: "/api",
      headers: { "Content-Type": "application/json" },
      fetch: fetchMock,
    }) as unknown as MockClient;
    await client.demo.echo.query({ file: new File(["abc"], "a.txt") });
    expect(calls[0]!.init.body).toBeInstanceOf(FormData);
    expect(findHeader(calls[0]!.init.headers, "content-type")).toBeUndefined();
  });

  test("Closing connection inside message callback cancels read and skips subsequent events in same batch", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: first\n\ndata: next\n\n"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const runtime: ClientRuntime = {
      url: "/api",
      headers: {},
      fetch: async () => okResponse(""),
      streamFetch: async () =>
        new Response(body, {
          headers: { "content-type": "text/event-stream" },
        }),
      storage: { get: () => null, set: () => {} },
    };
    const channel = callSse(runtime, "demo.stream", []);
    const messages: unknown[] = [];
    await new Promise<void>((resolve) => {
      channel.onmessage(({ data }) => {
        messages.push(data);
        channel.close();
        resolve();
      });
    });
    expect(cancelled).toBe(true);
    expect(body.locked).toBe(false);
    expect(messages).toEqual(["first"]);
  });

  test("callSse streams messages via mock stream, close interrupts", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"topic":"x"}\n\n'));
      },
    });
    const runtime: ClientRuntime = {
      url: "/api",
      headers: {},
      fetch: async () => okResponse(""),
      streamFetch: async () => ({
        status: 200,
        ok: true,
        headers: new Headers({ "content-type": "text/event-stream" }),
        body,
        text: async () => "",
      }),
      storage: { get: () => null, set: () => {} },
    };
    const channel = callSse(runtime, "demo.stream", [{ topic: "x" }]);
    try {
      const event = await new Promise<{ data: unknown; type: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), 2000);
        channel.onmessage((e) => {
          clearTimeout(timer);
          resolve(e);
        });
      });
      expect(event.type).toBe("message");
      expect(event.data).toEqual({ topic: "x" });
      expect(channel.readyState).toBe(1);
    } finally {
      channel.close();
    }
    expect(channel.readyState).toBe(2);
    expect(channel.signal.aborted).toBe(true);
  });
});
