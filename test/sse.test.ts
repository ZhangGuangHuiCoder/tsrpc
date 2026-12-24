/** SSE server serialization/backpressure and client-side framing/parsing */
import { describe, expect, test } from "bun:test";

import { SseSubject, useChannel, toSseResponse } from "../src/core/sse.ts";
import { createSseFramer } from "../src/client/shared.ts";

async function readAll(s: SseSubject): Promise<string> {
  const chunks: Uint8Array[] = [];
  const reader = s.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

describe("SseSubject serialization", () => {
  test("sendEvent outputs id/event/retry/data multi-line per protocol", async () => {
    const s = useChannel();
    s.sendEvent({ id: "1", event: "greet", retry: 1000, data: { a: 1 } });
    s.send("hello\nworld");
    s.comment("ping");
    s.close();
    expect(await readAll(s)).toBe('id: 1\nevent: greet\nretry: 1000\ndata: {"a":1}\n\ndata: hello\ndata: world\n\n: ping\n\n');
  });

  test("Newlines in id/event collapsed to spaces, invalid retry ignored", async () => {
    const s = useChannel();
    s.sendEvent({ id: "a\nb", event: "e\r\nx", data: "z" });
    s.sendEvent({ data: "q", retry: Number.POSITIVE_INFINITY });
    s.close();
    const text = await readAll(s);
    expect(text).toContain("id: a b\n");
    expect(text).toContain("event: e x\n");
    expect(text).not.toContain("retry:");
  });

  test("Multi-line heartbeat stays as one comment", async () => {
    const s = useChannel();
    s.comment("ping\r\nnext");
    s.close();
    expect(await readAll(s)).toBe(": ping next\n\n");
  });

  test("Strings serialized as-is, others as JSON", async () => {
    const s = new SseSubject();
    s.send("plain");
    s.send(undefined);
    s.send([1, 2]);
    s.close();
    expect(await readAll(s)).toBe("data: plain\n\ndata: \n\ndata: [1,2]\n\n");
  });

  test("toSseResponse carries long-connection headers, accepts ReadableStream directly", async () => {
    const s = useChannel();
    s.send({ ok: true });
    s.close();
    const res = toSseResponse(s);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(await res.text()).toContain('data: {"ok":true}');

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: raw\n\n"));
        controller.close();
      },
    });
    expect(await toSseResponse(stream).text()).toBe("data: raw\n\n");
  });
});

describe("SseSubject lifecycle", () => {
  test("onClose fires once; close is idempotent; send after close is silent", () => {
    const s = useChannel();
    let calls = 0;
    s.onClose(() => calls++).onClose(() => calls++);
    expect(s.closed).toBe(false);
    s.send(1);
    s.close();
    s.close();
    s.send({
      toJSON() {
        throw new Error("closed");
      },
    });
    expect(s.closed).toBe(true);
    expect(calls).toBe(2);
  });

  test("Registering onClose on an already-closed channel fires immediately", () => {
    const s = useChannel();
    s.close();
    let called = false;
    s.onClose(() => {
      called = true;
    });
    expect(called).toBe(true);
  });

  test("Client cancel triggers close and callbacks", async () => {
    const s = useChannel();
    let calls = 0;
    s.onClose(() => calls++);
    const reader = s.readable.getReader();
    await reader.cancel();
    expect(s.closed).toBe(true);
    expect(calls).toBe(1);
  });

  test("Auto-disconnect when backlog exceeds 1000 events", () => {
    const s = useChannel();
    let calls = 0;
    s.onClose(() => calls++);
    for (let i = 0; i < 2000; i++) s.send(i);
    expect(s.closed).toBe(true);
    expect(calls).toBe(1);
  });
});

describe("Client-side SSE parsing", () => {
  const events = (raw: string) => {
    const f = createSseFramer();
    return [...f.push(new TextEncoder().encode(raw)), ...f.end()];
  };

  test("createSseFramer parses multi-line data / comment / event / id / retry", () => {
    expect(events(": comment\nevent: msg\ndata: a\ndata: b\nid: 42\nretry: 250\n")).toEqual([{ event: "msg", data: "a\nb", id: "42", retry: 250 }]);
    expect(events("data:\n")).toEqual([{ data: "" }]);
    expect(events("data: x")).toEqual([{ data: "x" }]);
    expect(events(": only comment\n")).toEqual([]);
    expect(events("")).toEqual([]);
  });

  test("createSseFramer ignores invalid retry and unknown fields", () => {
    expect(events("data: x\nretry: +5\n")).toEqual([{ data: "x" }]);
    expect(events("data: x\nretry: abc\n")).toEqual([{ data: "x" }]);
    expect(events("unknown: y\ndata: x\n")).toEqual([{ data: "x" }]);
  });

  test("createSseFramer cross-chunk joining, CRLF splitting, and multi-event", () => {
    const enc = new TextEncoder();
    const f = createSseFramer();
    expect(f.push(enc.encode("data: he"))).toEqual([]);
    expect(f.push(enc.encode("llo\n\n"))).toEqual([{ data: "hello" }]);
    expect(f.push(enc.encode("data: a\r"))).toEqual([]);
    expect(f.push(enc.encode("\n\ndata: b\r\n\r\n"))).toEqual([{ data: "a" }, { data: "b" }]);
    expect(f.push(enc.encode("data: tail"))).toEqual([]);
    expect(f.end()).toEqual([{ data: "tail" }]);
  });

  test("Any byte boundary and empty chunks preserve event order", () => {
    const bytes = new TextEncoder().encode("data: 🎉🎉\r\rdata: b\r\ndata: c\n\n");
    for (let split = 0; split <= bytes.length; split++) {
      const f = createSseFramer();
      expect([...f.push(bytes.subarray(0, split)), ...f.push(new Uint8Array()), ...f.push(bytes.subarray(split)), ...f.end()]).toEqual([{ data: "🎉🎉" }, { data: "b\nc" }]);
    }
  });

  test("end flushes incomplete UTF-8 bytes in the decoder", () => {
    const f = createSseFramer();
    f.push(Uint8Array.of(...new TextEncoder().encode("data: "), 0xe4));
    expect(f.end()).toEqual([{ data: "�" }]);
  });

  test("createSseFramer correctly reassembles cross-chunk UTF-8 characters", () => {
    const bytes = new TextEncoder().encode("data: 🎉🎉\n\n");
    const f = createSseFramer();
    expect(f.push(bytes.subarray(0, 8))).toEqual([]);
    expect(f.push(bytes.subarray(8))).toEqual([{ data: "🎉🎉" }]);
  });

  test("createSseFramer end() returns trailing events not terminated by blank line", () => {
    const f = createSseFramer();
    expect(f.push(new TextEncoder().encode("event: end\ndata: x\n"))).toEqual([]);
    expect(f.end()).toEqual([{ event: "end", data: "x" }]);
    expect(f.end()).toEqual([]);
  });
});
