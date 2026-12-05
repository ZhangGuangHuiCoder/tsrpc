/**
 * Docs site: the `/oas` UI and OpenAPI spec.
 * With an access password set, HTTP Basic auth is used (the browser's native login dialog);
 * With no password, all `/oas/*` requests are allowed through.
 *
 * 文档站点：提供 `/oas` UI 和 OpenAPI 规范。
 * 设置了访问密码时使用 HTTP Basic 认证（浏览器原生登录弹窗）；
 * 未设置密码时放行所有 `/oas/*` 请求。
 */
import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";

import type { ControllerMap } from "../../core";
import { log } from "../../shared";
// TS 6 does not yet recognise text modules via import attributes; Bun resolves them correctly at build time
// TS 6 尚未支持通过 import attributes 识别 text 模块；Bun 在构建时能正确解析
// @ts-ignore
import oasUiSource from "./oas-ui.html" with { type: "text" };
import { createOpenApiDocument } from "./openapi";

// Bun's `type: "text"` returns a string at runtime; @types/bun still infers it as HTMLBundle
// Bun 的 `type: "text"` 在运行时返回字符串；@types/bun 仍将其推断为 HTMLBundle
const oasUiHtml = oasUiSource as unknown as string;

/**
 * Characters that must be escaped in a JSON literal to avoid closing `</script>` early or triggering JS line-separator ambiguity
 * JSON 字面量中必须转义的字符，以避免提前闭合 `</script>` 或触发 JS 行分隔符歧义
 */
const JSON_ESCAPES: [RegExp, string][] = [
  [/</g, "\\u003c"],
  [/>/g, "\\u003e"],
  [/&/g, "\\u0026"],
  [/\u2028/g, "\\u2028"],
  [/\u2029/g, "\\u2029"],
];

/**
 * Serialize to a JSON literal safe to embed in a `<script>`
 * 序列化为可安全嵌入 `<script>` 的 JSON 字面量
 */
function jsonForScript(value: unknown): string {
  return JSON_ESCAPES.reduce((json, [pattern, replacement]) => json.replace(pattern, replacement), JSON.stringify(value));
}

/**
 * Docs configuration (populated by `oas(options)`, see resolveOasConfig)
 * 文档配置（由 `oas(options)` 填充，参见 resolveOasConfig）
 */
export type OasConfig = {
  /**
   * Docs title
   * 文档标题
   */
  title: string;
  /**
   * API version
   * API 版本
   */
  version: string;
  /**
   * Description
   * 描述
   */
  description: string;
  /**
   * HTTP Basic username; defaults to `oas`
   * HTTP Basic 用户名；默认为 `oas`
   */
  username?: string;
  /**
   * HTTP Basic password; when unset, access requires no authentication. Basic is only base64 encoding, so production must use HTTPS
   * HTTP Basic 密码；未设置时无需认证即可访问。Basic 只是 base64 编码，因此生产环境必须使用 HTTPS
   */
  password?: string;
};

/**
 * Common prefix for the docs UI and spec
 * 文档 UI 与规范共用的路径前缀
 */
export const OAS_PATH = "/oas";
/**
 * OpenAPI JSON path
 * OpenAPI JSON 路径
 */
const OPENAPI_PATH = `${OAS_PATH}/openapi.json`;
/**
 * Basic auth realm
 * Basic 认证 realm
 */
const BASIC_REALM = "TSRPC API Docs";
/**
 * Default value when no username is configured
 * 未配置用户名时的默认值
 */
const DEFAULT_USERNAME = "oas";

/**
 * Non-cacheable JSON response headers
 * 不可缓存的 JSON 响应头
 */
const JSON_NO_STORE = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
} as const;
/**
 * Non-cacheable HTML response headers
 * 不可缓存的 HTML 响应头
 */
const HTML_NO_STORE = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
} as const;

// 1. Handler
// 1. 处理器
/**
 * Create the `/oas` handler: the spec is pre-serialized
 * 创建 `/oas` 处理器：规范已预先序列化
 */
export function createOasHandler({ title, version, description, username, password }: OasConfig, { controllers, endpoint }: { controllers: ControllerMap; endpoint: string }): (req: Request) => Promise<Response> {
  const specJson = JSON.stringify(
    createOpenApiDocument(controllers, endpoint, {
      title,
      version,
      description,
    }),
  );
  if (!password) log.warn("The API docs site has no access password (bootstrap({ oas: { password } })); anyone can access /oas and all API descriptions. Always set one for public-facing environments");
  const ctx: OasContext = {
    auth: password ? { username: username || DEFAULT_USERNAME, password } : undefined,
    title,
    specJson,
  };
  return (req) => handle(req, ctx);
}

// 2. Context and routing
// 2. 上下文与路由
type OasContext = {
  /**
   * Basic credentials; undefined when no password is set, meaning no authentication is required
   * Basic 凭据；未设置密码时为 undefined，表示无需认证
   */
  auth: { username: string; password: string } | undefined;
  /**
   * Page title
   * 页面标题
   */
  title: string;
  /**
   * Serialized OpenAPI document
   * 已序列化的 OpenAPI 文档
   */
  specJson: string;
};

/**
 * Route dispatch: Basic auth → spec → UI
 * 路由分发：Basic 认证 → 规范 → UI
 */
async function handle(req: Request, ctx: OasContext): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (!isAuthorized(req, ctx)) return unauthorized();

  if (pathname === OPENAPI_PATH) {
    return new Response(ctx.specJson, { headers: JSON_NO_STORE });
  }

  return serveUi(pathname, ctx.title);
}

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_NO_STORE, ...headers },
  });
}

// 3. Authorization
// 3. 鉴权
/**
 * 401 + `WWW-Authenticate` to make the browser show its native Basic login dialog
 * 返回 401 并附带 `WWW-Authenticate`，让浏览器弹出原生 Basic 登录框
 */
function unauthorized(): Response {
  return json({ error: "Unauthorized" }, 401, {
    "www-authenticate": `Basic realm="${BASIC_REALM}", charset="UTF-8"`,
  });
}

/**
 * Validate the username and password in `Authorization: Basic ...`
 * 校验 `Authorization: Basic ...` 中的用户名和密码
 */
function isAuthorized(req: Request, ctx: OasContext): boolean {
  if (!ctx.auth) return true;
  const credentials = readBasicAuth(req.headers.get("authorization"));
  return Boolean(credentials && secureEqual(credentials.username, ctx.auth.username) && secureEqual(credentials.password, ctx.auth.password));
}

/**
 * Parse Basic credentials; username and password are separated by the first colon
 * 解析 Basic 凭据；用户名和密码以第一个冒号分隔
 */
function readBasicAuth(header: string | null): { username: string; password: string } | undefined {
  const encoded = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header?.trim() || "")?.[1];
  if (!encoded) return undefined;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 0) return undefined;
  return {
    username: decoded.slice(0, separator),
    password: decoded.slice(separator + 1),
  };
}

/**
 * Constant-time comparison: hash both to fixed-length digests before comparing, avoiding byte-by-byte timing attacks
 * 常量时间比较：先对两者做哈希得到定长摘要再比较，避免逐字节的时序攻击
 */
function secureEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a, "utf8").digest(), createHash("sha256").update(b, "utf8").digest());
}

// 4. UI
// 4. 界面
/**
 * Docs UI single page: HTML is inlined as a string at build time; only runtime configuration is injected here
 * 文档 UI 单页应用：HTML 在构建时以字符串内联；此处只注入运行时配置
 */
function serveUi(pathname: string, title: string): Response {
  if (pathname !== OAS_PATH && pathname !== `${OAS_PATH}/`) return new Response("Not found", { status: 404 });
  // Inline HTML resources and config paths are all absolute; no <base> tag needed
  // 内联的 HTML 资源和配置路径都是绝对路径，无需 <base> 标签
  const config = { title, specUrl: OPENAPI_PATH };
  const html = oasUiHtml.replace("<head>", () => "<head><script>window.__ICE_OAS__=" + jsonForScript(config) + ";</script>");
  return new Response(html, { headers: HTML_NO_STORE });
}
