import { AsyncLocalStorage } from "node:async_hooks";

import type { Context } from "../core/middleware";
import { AUTH_HEADER } from "../shared/constants";
import { useException } from "../shared/error";

/**
 * Request-level context: created once per HTTP request at the entry point, readable throughout the async call chain
 * 请求级上下文：在入口处为每个 HTTP 请求创建一次，可在整个异步调用链中读取
 */
type RequestContext = {
  /**
   * Raw HTTP Request; absent when a procedure runs outside HTTP (e.g. a direct `resolve()` call in unit tests)
   * 原始 HTTP Request；在 HTTP 之外运行过程时不存在（例如单元测试中直接调用 `resolve()`）
   */
  req?: Request;
  /**
   * Response headers written during the request (e.g. Set-Authorization), merged into the final response by applyContextHeaders
   * 请求过程中写入的响应头（例如 Set-Authorization），由 applyContextHeaders 合并进最终响应
   */
  headers: Headers;
  /**
   * RPC context, written by the router before calling the handler
   * RPC 上下文，由路由器在调用处理器之前写入
   */
  rpc?: Context;
};

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Run within a request context
 * 在请求上下文中运行
 */
export function runWithRequest<T>(req: Request, fn: () => T): T {
  return storage.run({ req, headers: new Headers() }, fn);
}

/**
 * Run within an RPC context: when inside a request, write to the same store (visible to `Ctx` in async code);
 * outside HTTP (e.g. unit tests calling procedure.resolve directly), create a new store that carries only the RPC context.
 *
 * 在 RPC 上下文中运行：处于请求内时写入同一个存储（异步代码中的 `Ctx` 可见）；
 * 在 HTTP 之外（例如单元测试中直接调用 procedure.resolve）时新建一个只携带 RPC 上下文的存储。
 */
export function runWithRpcContext<T>(ctx: Context, fn: () => T): T {
  const store = storage.getStore();
  if (store) {
    store.rpc = ctx;
    return fn();
  }
  return storage.run({ headers: new Headers(), rpc: ctx }, fn);
}

/**
 * Read the current request context; return undefined if none
 * 读取当前请求上下文；没有则返回 undefined
 */
export function tryGetContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Read the current HTTP request; throw if called outside HTTP
 * 读取当前 HTTP 请求；在 HTTP 之外调用时抛出异常
 */
export function getRequest(): Request {
  return tryGetContext()?.req ?? useException("Missing HTTP request. Call this during HTTP request handling.");
}

/**
 * Write a response header: Set-Cookie may appear multiple times and is appended (identical values are not duplicated); others are overwritten
 * 写入响应头：Set-Cookie 可能出现多次，采用追加方式（相同值不会重复写入）；其余响应头被覆盖
 */
export function setHeader(headers: Headers, name: string, value: string): void {
  if (name.toLowerCase() !== "set-cookie") headers.set(name, value);
  else if (!headers.getSetCookie().includes(value)) headers.append(name, value);
}

/**
 * Return the response unchanged if its headers are writable; `Response.redirect()` / `Response.error()` / some `fetch()` results have immutable headers, in which case copy into a new Response
 * 若响应头可写则原样返回该响应；`Response.redirect()` / `Response.error()` / 部分 `fetch()` 结果的响应头不可写，此时复制到新的 Response 中
 */
export function writable(response: Response): Response {
  try {
    response.headers.append("x-ice-probe", "1");
    response.headers.delete("x-ice-probe");
    return response;
  } catch {
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers),
    });
  }
}

/**
 * Merge response headers written during the request into the final response; when `Set-Authorization` is present, add it to CORS Expose-Headers so browser clients can read it (cookie-like behavior)
 * 将请求过程中写入的响应头合并进最终响应；存在 `Set-Authorization` 时把它加入 CORS Expose-Headers，使浏览器端客户端可以读取它（类似 cookie 的行为）
 */
export function applyContextHeaders(input: Response): Response {
  const headers = tryGetContext()?.headers;
  if (!headers) return input;
  const response = writable(input);
  for (const [key, value] of headers) setHeader(response.headers, key, value);

  if (response.headers.has(AUTH_HEADER)) {
    const expose = response.headers.get("Access-Control-Expose-Headers");
    // Compare each comma-separated entry precisely — a simple substring match would wrongly treat `X-Set-Authorization-Extra` as already exposed, leaking the real auth header
    // 精确比较每个逗号分隔的条目——简单子串匹配会错误地把 `X-Set-Authorization-Extra` 当成已暴露，导致真正的认证头泄露
    if (
      !expose ||
      !expose
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .includes(AUTH_HEADER.toLowerCase())
    ) {
      response.headers.set("Access-Control-Expose-Headers", expose ? `${expose}, ${AUTH_HEADER}` : AUTH_HEADER);
    }
  }
  return response;
}
