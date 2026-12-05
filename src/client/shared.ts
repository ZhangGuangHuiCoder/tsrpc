/**
 * Types and helpers shared by clients (no Node API dependency)
 * 客户端共享的类型与工具（不依赖 Node API）
 */
import type { TokenStorage } from "./token";

// 1. Types
// 1. 类型
/**
 * Request parameters passed to `fetch`; `body` is a JSON string, or a `FormData` automatically assembled when an input contains a `Blob`
 * 传给 `fetch` 的请求参数；`body` 是 JSON 字符串，当入参中包含 `Blob` 时会自动组装成 `FormData`
 */
export type ClientRequestInit = {
  method: string;
  headers: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
};

/**
 * Minimal response shape a `fetch` implementation must return; a native `Response` satisfies it; `body` is needed only for SSE
 * `fetch` 实现必须返回的最小响应结构；原生 `Response` 即可满足；`body` 仅 SSE 需要
 */
export type ClientResponse = {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  body?: ReadableStream<Uint8Array> | null;
};

/**
 * Request implementation: replaceable with any environment's implementation (e.g. mini program `wx.request`); native `fetch` satisfies it
 * 请求实现：可替换为任意环境的实现（例如小程序 `wx.request`）；原生 `fetch` 即可满足
 */
export type ClientFetch = (url: string, init: ClientRequestInit) => Promise<ClientResponse>;

/**
 * RPC runtime: request URL, common headers, the fetch implementation, and token storage; headers are flattened once when the client is created, so each call only needs a shallow copy
 * RPC 运行时：请求 URL、公共请求头、fetch 实现与 token 存储；请求头在创建客户端时展平一次，因此每次调用只需浅拷贝
 */
export type ClientRuntime = {
  url: string;
  headers: Record<string, string>;
  fetch: ClientFetch;
  /**
   * SSE-specific request implementation: no `timeout` is applied (a stream is long-lived and should not be cut off by an overall timeout)
   * SSE 专用的请求实现：不应用 `timeout`（流是长连接，不应被整体超时切断）
   */
  streamFetch: ClientFetch;
  storage: TokenStorage;
};

/**
 * SSE event object, aligned with native MessageEvent's data / lastEventId
 * SSE 事件对象，与原生 MessageEvent 的 data / lastEventId 对齐
 */
export type SseMessageEvent<T = unknown> = {
  /**
   * Event type: "message" or the name given by the server's event: field
   * 事件类型："message" 或服务端 event: 字段给出的名称
   */
  type: string;
  /**
   * Parsed data (JSON already parsed, otherwise the raw string)
   * 解析后的数据（JSON 已解析，否则为原始字符串）
   */
  data: T;
  /**
   * The last event ID recorded by the server's id: field when this event fired (empty string if no id)
   * 事件触发时服务端 id: 字段记录的最后一个事件 ID（无 id 时为空字符串）
   */
  lastEventId: string;
};

/**
 * Error event object. Per MDN, an error event is a generic Event (not a MessageEvent, no data); a reason is included here for diagnostics
 * 错误事件对象。按 MDN，error 事件是通用 Event（不是 MessageEvent，没有 data）；这里额外带上 reason 便于诊断
 */
export type SseErrorEvent = {
  /**
   * Event name "error" (lowercase, as in MDN)
   * 事件名 "error"（小写，同 MDN）
   */
  type: "error";
  /**
   * Reason the connection failed (network error / HTTP status / Content-Type mismatch / stream end, etc.)
   * 连接失败的原因（网络错误 / HTTP 状态 / Content-Type 不匹配 / 流结束等）
   */
  reason: unknown;
  /**
   * readyState at trigger time: CONNECTING(0) while automatically reconnecting after a failed connection
   * 触发时的 readyState：连接失败后自动重连期间为 CONNECTING(0)
   */
  readyState: number;
};

/**
 * SSE subscription channel (fetch stream, may carry Authorization; fully aligned with EventSource)
 * SSE 订阅通道（fetch 流，可能携带 Authorization；与 EventSource 完全对齐）
 */
export type SseChannel = {
  /**
   * Signal that aborts the fetch stream
   * 用于中断 fetch 流的 signal
   */
  readonly signal: AbortSignal;
  /**
   * Current state: 0 CONNECTING / 1 OPEN / 2 CLOSED (same as EventSource)
   * 当前状态：0 CONNECTING / 1 OPEN / 2 CLOSED（同 EventSource）
   */
  readonly readyState: number;
  /**
   * Aligned with EventSource.onopen: fires after the connection is established (HTTP 200 + text/event-stream); also fires after a successful reconnect
   * 对齐 EventSource.onopen：连接建立后触发（HTTP 200 + text/event-stream）；重连成功后也会触发
   */
  onopen(cb: () => void): SseChannel;
  /**
   * Aligned with EventSource.onmessage: fires for all events with data (including named events), distinguished by event.type
   * 对齐 EventSource.onmessage：所有带 data 的事件都会触发（含具名事件），可通过 event.type 区分
   */
  onmessage(cb: (event: SseMessageEvent) => void): SseChannel;
  /**
   * Aligned with EventSource.onerror: fires on connection failure; reconnects automatically afterwards (unless close() or HTTP 204)
   * 对齐 EventSource.onerror：连接失败时触发；随后自动重连（除非调用了 close() 或收到 HTTP 204）
   */
  onerror(cb: (event: SseErrorEvent) => void): SseChannel;
  close(): void;
};

/**
 * A single SSE event block (separated by a blank line), with EventSource's event / data / id / retry fields
 * 单个 SSE 事件块（以空行分隔），包含 EventSource 的 event / data / id / retry 字段
 */
export type SseChunk = {
  event?: string;
  /**
   * When a data field is present, the joined value (possibly an empty string); undefined when absent
   * 存在 data 字段时为拼接后的值（可能是空字符串）；不存在时为 undefined
   */
  data?: string;
  id?: string;
  /**
   * Milliseconds parsed from the retry field
   * 从 retry 字段解析出的毫秒数
   */
  retry?: number;
};

// 2. Request helpers
// 2. 请求辅助
/**
 * Flatten a HeadersInit into a plain object
 * 将 HeadersInit 展平为普通对象
 */
export function toHeaderMap(init?: RequestInit["headers"]): Record<string, string> {
  const map: Record<string, string> = {};
  if (init == null) return map;
  if (typeof Headers !== "undefined" && init instanceof Headers) {
    init.forEach((v, k) => (map[k] = v));
  } else if (Array.isArray(init)) {
    for (const [k, v] of init) if (typeof k === "string" && typeof v === "string") map[k] = v;
  } else {
    for (const [k, v] of Object.entries(init)) if (typeof v === "string") map[k] = v;
  }
  return map;
}

/**
 * Find a header name case-insensitively
 * 按名称大小写不敏感地查找请求头
 */
export function findHeader(map: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(map).find((k) => k.toLowerCase() === lower);
}

/**
 * Positional arguments → RPC params: no arguments is null, a single argument is passed as-is, multiple arguments form an argument array.
 * When the single argument is itself an array, wrap it once more (`[arr]`): the server treats an array of params as a positional argument list, so without wrapping `f(['a','b'])` would become `f('a','b')`.
 *
 * 位置参数 → RPC params：无参数时为 null，单个参数原样传入，多个参数组成参数数组。
 * 当单个参数本身就是数组时，会再包一层（`[arr]`）：服务端把参数数组视为位置参数列表，不包一层的话 `f(['a','b'])` 会变成 `f('a','b')`。
 */
export function argsToParams(args: unknown[]): unknown {
  if (args.length === 0) return null;
  if (args.length === 1) return Array.isArray(args[0]) ? [args[0]] : args[0];
  return args;
}

/**
 * Append `controller.procedure` to the base endpoint as a slash path, e.g. `${base}/controller/procedure`
 * 把 `controller.procedure` 以斜杠路径追加到基础端点，例如 `${base}/controller/procedure`
 */
export function methodToUrl(base: string, method: string): string {
  return `${base.replace(/\/+$/, "")}/${method.split(".").join("/")}`;
}

/**
 * Put positional arguments into `?input=<JSON>`: the only input shape for read requests (query / stream); no query string when there are no inputs
 * 把位置参数放进 `?input=<JSON>`：这是只读请求（query / stream）唯一的入参形式；没有入参时不带查询串
 */
export function withInput(url: string, params: unknown): string {
  return params == null ? url : `${url}?input=${encodeURIComponent(JSON.stringify(params))}`;
}

/**
 * Parse JSON; return undefined when invalid (a valid `null` returns null, so the two are distinguishable)
 * 解析 JSON；无效时返回 undefined（合法的 `null` 会返回 null，两者可区分）
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// 3. SSE parsing
// 3. SSE 解析
/**
 * Collect fields until a blank line completes the event.
 * 收集字段，直到空行表示事件结束。
 */
class SseFields {
  #chunk: SseChunk = {};
  #data: string[] = [];

  add(line: string): void {
    if (!line || line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    switch (field) {
      case "data":
        this.#data.push(value);
        break;
      case "event":
        this.#chunk.event = value;
        break;
      case "id":
        this.#chunk.id = value;
        break;
      case "retry":
        if (/^[0-9]+$/.test(value)) this.#chunk.retry = Number(value);
        break;
    }
  }

  take(): SseChunk | null {
    const chunk = this.#chunk;
    if (this.#data.length) chunk.data = this.#data.join("\n");
    this.#chunk = {};
    this.#data.length = 0;
    return Object.keys(chunk).length ? chunk : null;
  }
}

/**
 * Consume each decoded line once. A CR terminates the line immediately,
 * even when the optional LF arrives in a later network chunk.
 *
 * 每消费一行解码后的内容一次。遇到 CR 立即结束该行，
 * 即使可选的 LF 在后续网络分片中才到达。
 */
export function createSseFramer(): {
  push(value: Uint8Array): SseChunk[];
  end(): SseChunk[];
} {
  const decoder = new TextDecoder();
  const fields = new SseFields();
  const fragments: string[] = [];
  let afterCr = false;

  function consume(text: string): SseChunk[] {
    const events: SseChunk[] = [];
    if (!text) return events;
    let start = afterCr && text.startsWith("\n") ? 1 : 0;
    afterCr = text.endsWith("\r");
    const breaks = /\r\n|[\r\n]/g;
    breaks.lastIndex = start;
    let match: RegExpExecArray | null;
    while ((match = breaks.exec(text))) {
      const part = text.slice(start, match.index);
      if (fragments.length) {
        fragments.push(part);
        fields.add(fragments.join(""));
        fragments.length = 0;
      } else if (part) {
        fields.add(part);
      } else {
        const event = fields.take();
        if (event) events.push(event);
      }
      start = breaks.lastIndex;
    }
    if (start < text.length) fragments.push(text.slice(start));
    return events;
  }

  return {
    push(value) {
      return consume(decoder.decode(value, { stream: true }));
    },
    end() {
      const events = consume(decoder.decode());
      fields.add(fragments.join(""));
      fragments.length = 0;
      afterCr = false;
      const tail = fields.take();
      if (tail) events.push(tail);
      return events;
    },
  };
}
