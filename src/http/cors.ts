/**
 * Cross-origin (CORS) HTTP middleware. Always registered; with no configuration it allows all origins (`*`) and logs a warning.
 * Production deployments must configure origin explicitly.
 *
 * 跨域（CORS）HTTP 中间件。始终注册；未配置时允许所有来源（`*`）并输出警告日志。
 * 生产部署必须显式配置 origin。
 */
import { log } from "../shared";
import type { HttpContext, HttpMiddleware } from "./middleware";

type CorsOrigin = string | readonly string[] | RegExp | ((origin: string) => string | false);

export type CorsOptions = {
  origin?: CorsOrigin;
  methods?: string | readonly string[];
  allowedHeaders?: string | readonly string[];
  exposedHeaders?: string | readonly string[];
  credentials?: boolean;
  maxAge?: number;
};

/**
 * Methods allowed when the option is omitted
 * 未配置该选项时允许的方法
 */
const DEFAULT_METHODS = "GET,HEAD,PUT,PATCH,POST,DELETE";
/**
 * Preflight cache duration in seconds when the option is omitted
 * 未配置该选项时预检缓存时长（秒）
 */
const DEFAULT_MAX_AGE = 7200;

/**
 * Whether the "no origin configured" warning has already been logged
 * 是否已经输出过「未配置 origin」的警告
 */
let warned = false;

/**
 * Create the CORS middleware. With no origin configured it allows all origins and warns once,
 * because that is unsafe for production.
 *
 * 创建 CORS 中间件。未配置 origin 时允许所有来源，并只警告一次，
 * 因为这对生产环境并不安全。
 */
export function corsMiddleware(config: CorsOptions = {}): HttpMiddleware {
  const { origin = "*", methods = DEFAULT_METHODS, allowedHeaders, exposedHeaders, credentials = false, maxAge = DEFAULT_MAX_AGE } = config;

  if (config.origin === undefined && !warned) {
    warned = true;
    log.warn('No CORS origin configured — allowing all origins (*). For production, set cors: { origin: ["https://your-domain.com"] } in bootstrap()');
  }

  function matchOrigin(requestOrigin: string): string | false {
    if (typeof origin === "function") return origin(requestOrigin) || false;
    if (Array.isArray(origin)) return origin.includes(requestOrigin) ? requestOrigin : false;
    if (origin instanceof RegExp) return origin.test(requestOrigin) ? requestOrigin : false;
    if (origin === "*") return credentials ? requestOrigin : "*";
    return origin === requestOrigin ? origin : false;
  }

  /**
   * Write the origin headers; a concrete origin must be advertised via `Vary` for caches
   * 写入来源相关响应头；具体来源必须通过 `Vary` 告知缓存
   */
  function allow(ctx: HttpContext, allowOrigin: string): void {
    ctx.set("Access-Control-Allow-Origin", allowOrigin);
    if (credentials) ctx.set("Access-Control-Allow-Credentials", "true");
    if (allowOrigin !== "*") markVary(ctx);
  }

  return async (ctx, next) => {
    const requestOrigin = ctx.get("Origin");
    if (!requestOrigin) return next();

    const allowOrigin = matchOrigin(requestOrigin);
    if (allowOrigin === false) {
      await next();
      markVary(ctx);
      return;
    }

    // Preflight: answer directly instead of entering the RPC / static dispatch
    // 预检请求：直接响应，不进入 RPC / 静态资源分发
    if (ctx.method === "OPTIONS" && ctx.get("Access-Control-Request-Method") !== null) {
      const headers = allowedHeaders?.toString() || ctx.get("Access-Control-Request-Headers");
      ctx.set("Access-Control-Allow-Methods", methods.toString());
      if (headers) ctx.set("Access-Control-Allow-Headers", headers);
      ctx.set("Access-Control-Max-Age", String(maxAge));
      ctx.res = new Response(null, { status: 204 });
      allow(ctx, allowOrigin);
      return;
    }

    await next();
    if (exposedHeaders) ctx.set("Access-Control-Expose-Headers", exposedHeaders.toString());
    allow(ctx, allowOrigin);
  };
}

/**
 * Append `Origin` to `Vary` unless it is already listed
 * 除非 `Origin` 已在列表中，否则把它追加到 `Vary`
 */
function markVary(ctx: HttpContext): void {
  const vary = ctx.res.headers.get("Vary");
  if (vary && /(^|,\s*)origin(\s*,|$)/i.test(vary)) return;
  ctx.set("Vary", vary ? `${vary}, Origin` : "Origin");
}
