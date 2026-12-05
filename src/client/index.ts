import type { ProcedureDef, RouterRecord } from "../core/router";
import { useException } from "../shared/error";
import { argsToParams, findHeader, methodToUrl, parseJson, toHeaderMap, type ClientFetch, type ClientRuntime, type SseChannel } from "./shared";
import { callSse } from "./sse";
import { applyToken, createTokenStore, saveResponseToken, type TokenStorage } from "./token";

export type { TokenStorage } from "./token";
export type { ClientFetch, ClientRequestInit, ClientResponse, SseErrorEvent, SseMessageEvent } from "./shared";

// 1. Types: client inferred from the server's App
// 1. 类型：客户端由服务端的 App 推导
/**
 * Client entry options
 * 客户端入口选项
 */
export type UseClientOptions = {
  /**
   * RPC endpoint path (must match the server's `bootstrap({ endpoint })`)
   * RPC 端点路径（必须与服务端的 `bootstrap({ endpoint })` 一致）
   */
  url: string;
  headers?: RequestInit["headers"];
  /**
   * Request timeout in milliseconds: passed to the fetch implementation via `signal`, requires `AbortSignal`
   * 请求超时时间（毫秒）：通过 `signal` 传给 fetch 实现，需要 `AbortSignal` 支持
   */
  timeout?: number;
  /**
   * Request implementation, defaults to native `fetch`; environments without `fetch` (e.g. mini programs) can plug one in here.
   * The `body` it receives is a JSON string, or a `FormData` automatically assembled when an input contains a `Blob`; how to send it is up to the implementation.
   *
   * 请求实现，默认使用原生 `fetch`；没有 `fetch` 的环境（例如小程序）可以在这里接入自己的实现。
   * 它收到的 `body` 是 JSON 字符串；当入参中包含 `Blob` 时会自动组装成 `FormData`，具体如何发送由该实现决定。
   */
  fetch?: ClientFetch;
  /**
   * Token storage, defaults to `localStorage` and falls back to memory; environments such as mini programs can plug one in here
   * Token 存储，默认使用 `localStorage` 并回退到内存；小程序等环境可以在这里接入自己的实现
   */
  storage?: TokenStorage;
};

type ProcedureClient<T extends ProcedureDef> = T["kind"] extends "sse"
  ? { stream: (...args: T["input"]) => SseChannel }
  : T["kind"] extends "raw"
    ? // raw procedures return a native Response (e.g. file download); skip JSON decoding, caller builds a GET URL
    // 原始过程返回原生 Response（例如文件下载）；跳过 JSON 解码，由调用方自行构造 GET URL
      Record<string, never>
    : {
        /**
         * POST, corresponding to `@Query` (read-only semantics); when an input contains a `Blob` (such as `File`), it is sent as multipart automatically
         * POST，对应 `@Query`（只读语义）；当入参中包含 `Blob`（例如 `File`）时自动以 multipart 发送
         */
        query: (...args: T["input"]) => Promise<T["output"]>;
        /**
         * POST, corresponding to `@Mutation`; when an input contains a `Blob` (such as `File`), it is sent as multipart automatically
         * POST，对应 `@Mutation`；当入参中包含 `Blob`（例如 `File`）时自动以 multipart 发送
         */
        mutate: (...args: T["input"]) => Promise<T["output"]>;
      };

/**
 * Server-side `typeof app`
 * 服务端的 `typeof app`
 */
type ClientSource = { readonly __shape?: RouterRecord };

type InferClient<T extends ClientSource, S extends RouterRecord = NonNullable<T["__shape"]>> = {
  [C in keyof S & string]: {
    [P in keyof S[C] & string]: ProcedureClient<S[C][P]>;
  };
};

// 2. Entry point
// 2. 入口
/**
 * Create a typed client: `T` is the server's `typeof app`
 * 创建一个类型安全的客户端：`T` 为服务端的 `typeof app`
 */
export function useClient<T extends ClientSource>(options: UseClientOptions): InferClient<T> {
  const { url, headers, timeout, fetch, storage } = options;
  const request = fetch ?? nativeFetch();
  return createProxyClient({
    url,
    headers: toHeaderMap(headers),
    fetch: withTimeout(request, timeout),
    streamFetch: request,
    storage: storage ?? createTokenStore(),
  }) as InferClient<T>;
}

/**
 * Native fetch: must be called through globalThis (a detached call causes an Illegal invocation); the body is already shaped by the caller, this only forwards it
 * 原生 fetch：必须通过 globalThis 调用（脱离后调用会触发 Illegal invocation）；body 已由调用方组装，这里只做透传
 */
function nativeFetch(): ClientFetch {
  if (typeof globalThis.fetch !== "function") useException("No fetch in this environment; provide it via useClient({ fetch })");
  return (url, init) => globalThis.fetch(url, init as RequestInit);
}

/**
 * Add a timeout signal when a timeout is set
 * 设置了超时时加上超时 signal
 */
function withTimeout(fetch: ClientFetch, timeout?: number): ClientFetch {
  if (timeout == null) return fetch;
  return (url, init) => {
    const timeoutSignal = AbortSignal.timeout(timeout);
    return fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal,
    });
  };
}

// 3. Two-level Proxy: `client.controller.procedure.query / mutate / stream` (created on demand and cached)
// 3. 两级 Proxy：`client.controller.procedure.query / mutate / stream`（按需创建并缓存）
function createProxyClient(runtime: ClientRuntime): object {
  return lazyProxy((controller) =>
    lazyProxy((procedure) => {
      const method = `${controller}.${procedure}`;
      const url = methodToUrl(runtime.url, method);
      const call = (...args: unknown[]) => callRpc(runtime, url, args);
      return {
        query: call,
        mutate: call,
        stream: (...args: unknown[]) => callSse(runtime, method, args),
      };
    }),
  );
}

/**
 * A Proxy that creates and caches a property on first access
 * 一个 Proxy：属性首次访问时创建并缓存
 */
function lazyProxy(create: (key: string) => object): object {
  const cache = new Map<string, object>();
  return new Proxy(
    {},
    {
      get(_, key) {
        // Symbol keys (inspect / toPrimitive, etc.) and `then` (to avoid being treated as a Promise) are not procedure names
        // Symbol 键（inspect / toPrimitive 等）与 `then`（避免被当作 Promise）都不是过程名
        if (typeof key !== "string" || key === "then") return undefined;
        let value = cache.get(key);
        if (!value) cache.set(key, (value = create(key)));
        return value;
      },
    },
  );
}

// 4. RPC call
// 4. RPC 调用
/**
 * Send an RPC: both `query` and `mutate` use POST (JSON or form), with all inputs in the request body; `query` is read-only in semantics only.
 * SSE uses GET, see callSse.
 *
 * 发送一次 RPC：`query` 与 `mutate` 都使用 POST（JSON 或表单），所有入参都放在请求体中；`query` 只是语义上只读。
 * SSE 使用 GET，参见 callSse。
 */
async function callRpc(runtime: ClientRuntime, url: string, args: unknown[]): Promise<unknown> {
  const headers = { ...runtime.headers };
  applyToken(headers, await runtime.storage.get());

  const response = await runtime.fetch(url, {
    method: "POST",
    headers,
    body: postBody(headers, args),
  });

  await saveResponseToken(response, runtime.storage);
  return decodeRpcResponse(response.status, await response.text(), response.ok);
}

/**
 * POST body: when the single input is a plain object containing a `Blob` (`File` is also a `Blob`), it is converted to `FormData` automatically (keys become field names, arrays expand into repeated values); everything else is sent as JSON.
 * POST 请求体：当唯一入参是包含 `Blob` 的普通对象时（`File` 也是 `Blob`），自动转换为 `FormData`（键作为字段名，数组展开为重复值）；其余情况按 JSON 发送
 */
function postBody(headers: Record<string, string>, args: unknown[]): unknown {
  if (typeof FormData === "undefined") return jsonBody(headers, args);
  if (args[0] instanceof FormData) useException("RPC does not accept FormData; pass a plain object containing the file, e.g. { file }");
  const params = argsToParams(args);
  if (!isRecord(params) || !hasBlob(params)) return jsonBody(headers, args);
  // Let the runtime set Content-Type (with boundary)
  // 交由运行时设置 Content-Type（含 boundary）
  const contentType = findHeader(headers, "content-type");
  if (contentType) delete headers[contentType];
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) appendField(form, key, value);
  return form;
}

function jsonBody(headers: Record<string, string>, args: unknown[]): string {
  if (!findHeader(headers, "content-type")) headers["content-type"] = "application/json";
  return JSON.stringify(argsToParams(args));
}

/**
 * Plain object (including null-prototype objects), excluding arrays, `Date`, and class instances
 * 普通对象（含 null 原型对象），排除数组、`Date` 与类实例
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Whether a top-level field or array element is a `Blob`: only one level is inspected, enough for `{ file }` and `{ files: [...] }`, and avoids getting stuck on self-references
 * 顶层字段或数组元素是否为 `Blob`：只检查一层，足以覆盖 `{ file }` 与 `{ files: [...] }`，同时避免在自引用上陷入死循环
 */
function hasBlob(params: Record<string, unknown>): boolean {
  return Object.values(params).some((value) => (Array.isArray(value) ? value.some((item) => item instanceof Blob) : value instanceof Blob));
}

/**
 * A single field: skip nullish values, append arrays one by one, keep `Blob` as-is (with filename), serialize nested objects to JSON, stringify everything else
 * 单个字段：跳过 nullish 值，数组逐项追加，`Blob` 原样保留（带文件名），嵌套对象序列化为 JSON，其余值转为字符串
 */
function appendField(form: FormData, key: string, value: unknown): void {
  if (value == null) return;
  if (value instanceof Blob) {
    form.append(key, value, value instanceof File ? value.name : undefined);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) appendField(form, key, item);
    return;
  }
  form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
}

/**
 * Decode a response: on failure throw a standard Error whose cause carries `{ status, data }` (status is the HTTP status code, see HttpErrorCause)
 * 解码响应：失败时抛出标准 Error，其 cause 携带 `{ status, data }`（status 为 HTTP 状态码，参见 HttpErrorCause）
 */
function decodeRpcResponse(status: number, text: string, ok: boolean): unknown {
  const json = parseJson(text);
  if (!ok) {
    const error = typeof json === "object" && json !== null ? (json as { message?: unknown; data?: unknown }) : {};
    useException(typeof error.message === "string" ? error.message : "Request failed", { status, data: error.data });
  }
  if (json === undefined)
    useException("RPC response is not valid JSON", {
      status,
      data: text || undefined,
    });
  return json;
}
