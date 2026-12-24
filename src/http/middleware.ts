import { useException } from "../shared/error";
import { setHeader, writable } from "./async-context";

/**
 * HTTP onion middleware (aligned with Koa: `(ctx, next) => ...`); the return value is ignored, and the response is written on ctx
 * HTTP 洋葱中间件（与 Koa 对齐：`(ctx, next) => ...`）；返回值被忽略，响应写在 ctx 上
 */
export type HttpMiddleware = (ctx: HttpContext, next: () => Promise<void>) => unknown | Promise<unknown>;

/**
 * HTTP request context, aligned with the common surface of Koa `ctx` (`req` / `res` / `method` / `path` / `url` / `query` / `state` / `get` / `set` / `throw`);
 * `url` is a parsed `URL` (more direct than Koa's path+search strings in the Fetch runtime).
 *
 * HTTP 请求上下文，对齐 Koa `ctx` 的常用接口（`req` / `res` / `method` / `path` / `url` / `query` / `state` / `get` / `set` / `throw`）；
 * `url` 是解析好的 `URL`（在 Fetch 运行时中比 Koa 的 path+search 字符串更直接）。
 */
export class HttpContext {
  /**
   * Parsed URL
   * 解析好的 URL
   */
  readonly url: URL;
  /**
   * State shared across middleware, aligned with Koa `ctx.state`
   * 跨中间件共享的状态，对齐 Koa `ctx.state`
   */
  readonly state: Record<string, unknown> = {};
  readonly #headers = new Headers();
  #res = new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

  constructor(
    /**
     * Raw Request
     * 原始 Request
     */
    readonly req: Request,
  ) {
    this.url = new URL(req.url);
  }

  /**
   * HTTP method
   * HTTP 方法
   */
  get method(): string {
    return this.req.method;
  }

  /**
   * Pathname, excluding the query string
   * 不含查询字符串的路径名
   */
  get path(): string {
    return this.url.pathname;
  }

  /**
   * Query parameters
   * 查询参数
   */
  get query(): URLSearchParams {
    return this.url.searchParams;
  }

  /**
   * Current response; 404 if `next()` was not called and no value was assigned
   * 当前响应；若未调用 `next()` 且未赋值则为 404
   */
  get res(): Response {
    return this.#res;
  }

  set res(response: Response) {
    this.#res = writable(response);
    for (const [key, value] of this.#headers) setHeader(this.#res.headers, key, value);
  }

  /**
   * Read a request header, aligned with Koa `ctx.get`
   * 读取请求头，对齐 Koa `ctx.get`
   */
  get(name: string): string | null {
    return this.req.headers.get(name);
  }

  /**
   * Write a response header (preserved even after `res` is replaced), aligned with Koa `ctx.set`; `Set-Cookie` is appended, others are overwritten
   * 写入响应头（即使 `res` 被替换也会保留），对齐 Koa `ctx.set`；`Set-Cookie` 为追加，其余为覆盖
   */
  set(name: string, value: string): void {
    setHeader(this.#headers, name, value);
    this.#res = writable(this.#res);
    setHeader(this.#res.headers, name, value);
  }

  /**
   * Throw a standard Error whose `cause` carries status to abort the chain, aligned with Koa `ctx.throw`
   * 抛出一个标准 Error，其 `cause` 携带状态码以中断调用链，对齐 Koa `ctx.throw`
   */
  throw(status: number, message?: string): never {
    useException(message ?? "Error", { status });
  }
}
