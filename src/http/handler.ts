/**
 * HTTP request handling, in execution order:
 * request context → HTTP middleware onion → terminal dispatch (RPC / tail middleware) → RPC router → read input → run procedure → response.
 * All errors are thrown via useException and converted to standard HTTP status codes by errorResponse.
 *
 * HTTP 请求处理，按执行顺序：
 * 请求上下文 → HTTP 中间件洋葱 → 终结分发（RPC / 尾部中间件）→ RPC 路由 → 读取输入 → 执行过程 → 响应。
 * 所有错误都通过 useException 抛出，并由 errorResponse 转换为标准 HTTP 状态码。
 */
import type { Router } from "../core";
import type { ZodType } from "zod";
import { coerceFormInput, readQueryInput } from "../core/input";
import { errMessage, isUnder, log, parseByteSize, useException } from "../shared";
import { runOnion } from "../shared/onion";
import { applyContextHeaders, runWithRequest } from "./async-context";
import { bodyReadError, limitRequestBody } from "./body-limit";
import { HttpContext, type HttpMiddleware } from "./middleware";
import { errorResponse, jsonResponse, resolveSse } from "./response";

/**
 * Standard Web fetch handler signature
 * 标准 Web fetch 处理器签名
 */
export type HttpHandler = (request: Request) => Response | Promise<Response>;

/**
 * Return type of Request.formData(), matching the Fetch runtime
 * Request.formData() 的返回类型，与 Fetch 运行时一致
 */
type ParsedFormData = Awaited<ReturnType<Request["formData"]>>;

/**
 * RPC and middleware configuration
 * RPC 与中间件配置
 */
type HandlerConfig = {
  router: Router;
  endpoint: string;
  /**
   * Overall multipart size limit, e.g. `200mb`
   * multipart 总大小上限，例如 `200mb`
   */
  maxBodySize: string;
  /**
   * JSON and urlencoded body size limit, e.g. `1mb`
   * JSON 与 urlencoded 请求体大小上限，例如 `1mb`
   */
  maxJsonSize: string;
  /**
   * Per-file multipart size limit, e.g. `20mb`
   * 单个 multipart 文件的大小上限，例如 `20mb`
   */
  maxFileSize: string;
  /**
   * HTTP middleware wrapping RPC and terminal dispatch
   * 包裹 RPC 与终结分发的 HTTP 中间件
   */
  middleware: readonly HttpMiddleware[];
  /**
   * Tail middleware that claims requests outside RPC, in order
   * 按顺序接管 RPC 之外请求的尾部中间件
   */
  tail: readonly HttpMiddleware[];
};

/**
 * Create the request context; HTTP middleware onion wraps terminal dispatch
 * 创建请求上下文；HTTP 中间件洋葱包裹终结分发
 */
export function createHttpHandler({ middleware, tail, ...rpcConfig }: HandlerConfig): HttpHandler {
  const rpc = createRpcHandler(rpcConfig);

  return (request) =>
    runWithRequest(request, async () => {
      const ctx = new HttpContext(request);
      try {
        await runOnion<HttpContext, void>(middleware, ctx, async () => {
          // RPC handles requests under the configured endpoint; the rest fall through to tail middleware (calling next() means "unclaimed"); if nothing claims it, return 404
          // RPC 处理配置前缀之下的请求；其余请求落到尾部中间件（调用 next() 表示「不接管」）；若无人接管则返回 404
          if (isUnder(ctx.path, rpcConfig.endpoint)) ctx.res = await rpc(ctx.req, ctx.url);
          else
            await runOnion<HttpContext, void>(tail, ctx, () => {
              ctx.res = jsonResponse({ code: 404, message: "Resource not found" }, 404);
            });
        });
      } catch (err) {
        log.error(`HTTP middleware: ${errMessage(err)}`);
        ctx.res = errorResponse(err);
      }
      return applyContextHeaders(ctx.res);
    });
}

/**
 * RPC handler: resolves the route and input, runs the procedure, and writes back JSON / SSE / a native Response; must be called within a request context
 * RPC 处理器：解析路由与输入，执行过程，并回写 JSON / SSE / 原生 Response；必须在请求上下文中调用
 */
function createRpcHandler(config: Pick<HandlerConfig, "router" | "endpoint" | "maxBodySize" | "maxJsonSize" | "maxFileSize">): (req: Request, url: URL) => Promise<Response> {
  const { router, endpoint } = config;
  // Parse size strings once up front to avoid re-running regex on every request
  // 提前一次性解析大小字符串，避免每个请求都重新执行正则
  const maxBodySize = parseByteSize(config.maxBodySize, "maxBodySize");
  const maxJsonSize = parseByteSize(config.maxJsonSize, "maxJsonSize");
  const maxFileSize = parseByteSize(config.maxFileSize, "maxFileSize");

  /**
   * JSON RPC (`@Query` / `@Mutation`) always uses POST: form or JSON body; `@SSE` / `@Raw` remain GET, with input from `?input=<JSON>`.
   * The body is read before the procedure's middleware (e.g. a sign-in guard), so unauthenticated requests are also fully read: only multipart uses the larger `maxBodySize`, while JSON and urlencoded use the smaller `maxJsonSize`.
   *
   * JSON RPC（`@Query` / `@Mutation`）始终使用 POST：表单或 JSON 请求体；`@SSE` / `@Raw` 仍为 GET，输入来自 `?input=<JSON>`。
   * 请求体在过程的中间件（例如登录守卫）之前读取，因此未认证的请求也会被完整读取：只有 multipart 使用较大的 `maxBodySize`，JSON 与 urlencoded 使用较小的 `maxJsonSize`。
   */
  async function readInput(req: Request, url: URL, schema?: ZodType<unknown>): Promise<unknown> {
    if (req.method === "GET") return readQueryInput(url.searchParams);
    const contentType = req.headers.get("content-type") ?? "";
    const multipart = contentType.includes("multipart/form-data");
    const isForm = multipart || contentType.includes("application/x-www-form-urlencoded");
    if (!isForm) return readJsonBody(req, maxJsonSize);

    const form = await readFormData(req, multipart ? maxBodySize : maxJsonSize, maxFileSize);
    return coerceFormInput(schema, entriesToInput(form.entries()));
  }

  return async (req, url) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });

    // Match precisely on the path segment after endpoint: strip only the leading slash; everything else (extra slashes, trailing slash) counts as a miss
    // 精确匹配 endpoint 之后的路径片段：只去掉开头的斜杠；其余情况（多余斜杠、结尾斜杠）都算未命中
    const procedure = router.get(url.pathname.slice(endpoint.length).replace(/^\//, ""));
    try {
      if (req.method !== "GET" && req.method !== "POST") useException("Method not allowed", { status: 405 });
      if (!procedure) useException(`Method not found: ${url.pathname}`, { status: 404 });
      // JSON RPC always uses POST; SSE requires GET (EventSource), raw keeps GET for file downloads
      // JSON RPC 始终使用 POST；SSE 需要 GET（EventSource），raw 为文件下载保留 GET
      const expected = procedure.kind === "sse" || procedure.kind === "raw" ? "GET" : "POST";
      if (req.method !== expected) useException(`Method ${procedure.method} must be called with ${expected}`, { status: 400 });

      const params = await readInput(req, url, procedure.schema);
      if (procedure.kind === "sse") return await resolveSse(procedure, params, req);
      const result = await procedure.resolve(params, req);
      // Raw procedures (e.g. PDF / file downloads) return a Response directly, passed through as-is without JSON wrapping
      // Raw 过程（例如 PDF / 文件下载）直接返回 Response，原样透传，不做 JSON 包装
      if (procedure.kind !== "raw") return jsonResponse(result);
      return result instanceof Response ? result : useException(`Raw procedure ${procedure.method} must return a Response instance`, { status: 500 });
    } catch (err) {
      const response = errorResponse(err);
      // Unexpected exceptions (500) should be logged
      // 未预期的异常（500）应当记录日志
      if (response.status === 500) log.error(`RPC ${procedure?.method ?? url.pathname}: ${errMessage(err)}`);
      return response;
    }
  };
}

/**
 * Merge entries (FormData / URLSearchParams) into an input object: repeated keys collapse into an array; an empty collection returns undefined.
 * Uses a Map then `Object.fromEntries` so keys like `__proto__` do not hit the prototype chain.
 *
 * 将条目（FormData / URLSearchParams）合并为输入对象：重复的键折叠成数组；集合为空时返回 undefined。
 * 先用 Map 再用 `Object.fromEntries`，使 `__proto__` 之类的键不会命中原型链。
 */
function entriesToInput(entries: IterableIterator<[string, unknown]>): unknown {
  const bucket = new Map<string, unknown>();
  for (const [key, value] of entries) {
    if (!bucket.has(key)) {
      bucket.set(key, value);
      continue;
    }
    const existing = bucket.get(key);
    if (Array.isArray(existing)) existing.push(value);
    else bucket.set(key, [existing, value]);
  }
  return bucket.size ? Object.fromEntries(bucket) : undefined;
}

/**
 * Parse the form within the upload limit, then validate each file size; a total/per-file overflow throws 413, malformed input throws 400
 * 在上传上限内解析表单，再逐个校验文件大小；总量或单文件超限抛出 413，输入格式错误抛出 400
 */
async function readFormData(req: Request, maxBytes: number, maxFileSize: number): Promise<ParsedFormData> {
  const limited = limitRequestBody(req, maxBytes);
  let form: ParsedFormData;
  try {
    form = await limited.formData();
  } catch {
    bodyReadError(limited);
  }

  for (const value of form.values()) {
    if (value instanceof Blob && value.size > maxFileSize) useException("Uploaded file too large", { status: 413 });
  }
  return form;
}

/**
 * Parse the JSON body within the limit: an empty body is undefined, overflow throws 413, invalid JSON throws 400
 * 在上限内解析 JSON 请求体：空请求体为 undefined，超限抛出 413，非法 JSON 抛出 400
 */
async function readJsonBody(req: Request, maxBytes: number): Promise<unknown> {
  if (!req.body) return undefined;
  const limited = limitRequestBody(req, maxBytes);
  try {
    const text = await limited.text();
    return text.length === 0 ? undefined : (JSON.parse(text) as unknown);
  } catch {
    bodyReadError(limited);
  }
}
